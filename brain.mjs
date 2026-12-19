export function decide(request, ctx = {}) {
  const policy = ctx.policy || {};
  
  const APPROVAL_LIMIT_CENTS = policy.approval_limit_cents ?? 25000;
  const HOLIDAY_LIMIT_CENTS = policy.holiday_limit_cents ?? 15000;
  const LABEL_FEE_CENTS = policy.label_fee_cents ?? 800;
  const REFUND_WINDOW_DAYS = policy.refund_window_days ?? 30;
  const HOLIDAY_REFUND_WINDOW_DAYS = policy.holiday_refund_window_days ?? 45;
  const LATE_MAX_DAYS = policy.late_max_days ?? 60;
  const HANDOFF_RETURNS_OVER = policy.handoff_returns_over ?? 3;
  const HOLIDAY_CREDIT_BONUS_PCT = policy.holiday_credit_bonus_pct ?? 10;
  const HOLIDAY_FROM = policy.holiday_from ?? "11-15";
  const HOLIDAY_TO = policy.holiday_to ?? "12-31";
  const HOLIDAY_LIVE = policy.holiday_live ?? false;
  const REPEAT_COUNTS_CURRENT = policy.repeat_counts_current ?? true;
  const SIGNOFF = policy.signoff ?? "Halden Trail Support";

  const world_calls = [];

  function isHolidayPeriod(dateStr) {
    if (!HOLIDAY_LIVE) return false;
    const date = new Date(dateStr);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const [fromMonth, fromDay] = HOLIDAY_FROM.split("-").map(Number);
    const [toMonth, toDay] = HOLIDAY_TO.split("-").map(Number);
    const dateVal = month * 100 + day;
    const fromVal = fromMonth * 100 + fromDay;
    const toVal = toMonth * 100 + toDay;
    return dateVal >= fromVal && dateVal <= toVal;
  }

  function daysSince(dateStr, referenceDate) {
    const past = new Date(dateStr);
    const ref = new Date(referenceDate);
    const diffMs = ref - past;
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  const req = request || {};
  const action = (req.action || "").toLowerCase();
  const orderDate = req.order_date || req.orderDate;
  const requestDate = req.request_date || req.requestDate || new Date().toISOString();
  const amountCents = req.amount_cents || req.amountCents || 0;
  const previousReturns = req.previous_returns ?? req.previousReturns ?? 0;
  const currentReturn = REPEAT_COUNTS_CURRENT ? 1 : 0;
  const totalReturns = previousReturns + currentReturn;
  const isHoliday = isHolidayPeriod(requestDate);

  if (action === "refund" || action === "return") {
    const refundWindow = isHoliday ? HOLIDAY_REFUND_WINDOW_DAYS : REFUND_WINDOW_DAYS;
    const approvalLimit = isHoliday ? HOLIDAY_LIMIT_CENTS : APPROVAL_LIMIT_CENTS;

    if (totalReturns > HANDOFF_RETURNS_OVER) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: 0,
        summary: `Customer has exceeded ${HANDOFF_RETURNS_OVER} returns. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    if (orderDate) {
      const daysSinceOrder = daysSince(orderDate, requestDate);

      if (daysSinceOrder > LATE_MAX_DAYS) {
        return {
          status: "denied",
          action: "refund_denied",
          amount_cents: 0,
          summary: `Refund denied. Order is ${daysSinceOrder} days old, exceeding the maximum ${LATE_MAX_DAYS} day limit. — ${SIGNOFF}`,
          world_calls
        };
      }

      if (daysSinceOrder > refundWindow) {
        const lateFee = LABEL_FEE_CENTS;
        const refundAmount = Math.max(0, amountCents - lateFee);

        if (refundAmount > approvalLimit) {
          return {
            status: "handoff",
            action: "escalate_to_agent",
            amount_cents: 0,
            summary: `Refund amount ${refundAmount} cents exceeds approval limit. Escalating to agent. — ${SIGNOFF}`,
            world_calls
          };
        }

        return {
          status: "approved",
          action: "refund_with_label_fee",
          amount_cents: refundAmount,
          summary: `Refund approved with ${lateFee} cent label fee deducted (outside ${refundWindow}-day window). — ${SIGNOFF}`,
          world_calls
        };
      }
    }

    if (amountCents > approvalLimit) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: 0,
        summary: `Refund amount ${amountCents} cents exceeds approval limit of ${approvalLimit} cents. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    return {
      status: "approved",
      action: "refund_full",
      amount_cents: amountCents,
      summary: `Full refund approved for ${amountCents} cents. — ${SIGNOFF}`,
      world_calls
    };
  }

  if (action === "store_credit" || action === "credit") {
    let creditAmount = amountCents;
    
    if (isHoliday) {
      const bonus = Math.floor(amountCents * HOLIDAY_CREDIT_BONUS_PCT / 100);
      creditAmount = amountCents + bonus;
    }

    const approvalLimit = isHoliday ? HOLIDAY_LIMIT_CENTS : APPROVAL_LIMIT_CENTS;

    if (creditAmount > approvalLimit) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: 0,
        summary: `Store credit amount ${creditAmount} cents exceeds approval limit. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    return {
      status: "approved",
      action: "store_credit_issued",
      amount_cents: creditAmount,
      summary: `Store credit of ${creditAmount} cents issued${isHoliday ? ` (includes ${HOLIDAY_CREDIT_BONUS_PCT}% holiday bonus)` : ""}. — ${SIGNOFF}`,
      world_calls
    };
  }

  if (action === "status" || action === "order_status") {
    return {
      status: "approved",
      action: "provide_status",
      amount_cents: 0,
      summary: `Order status inquiry received. — ${SIGNOFF}`,
      world_calls
    };
  }

  return {
    status: "handoff",
    action: "escalate_to_agent",
    amount_cents: 0,
    summary: `Unable to process request automatically. Escalating to agent. — ${SIGNOFF}`,
    world_calls
  };
}