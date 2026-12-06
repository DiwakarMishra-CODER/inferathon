import { describe, expect, it } from "vitest";
import type { ActionProposal, RuleId, RuleOutcome } from "@/types";
import { previewDemoForecast } from "@/lib/forecast";
import { decide, judge, recheckBlockingRules, runRules, type GuardContext, type OrderFacts } from "./rules";

/**
 * The 9 rules, one at a time, with fixed facts, on Chashni Sweets' story (today is Thu 3 Dec 2026). Rules 6 and 7 use
 * the demo shop's real forecast: before Shubh Vivah Caterers pay, Thu 10 Dec closes at ₹43,000 (₹7,000 short of the
 * ₹50,000 minimum); after, at ₹91,000.
 */

const TODAY = "2026-12-03";
const AT = { decidedAt: "2026-12-03T10:00:00+05:30", demoDate: TODAY };
const SHUBH: OrderFacts = { id: "ord_1090", number: 1090, status: "ABANDONED", riskHold: false, totalCents: 48_000_00, upiRequestId: null, customerName: "Shubh Vivah Caterers", contactConsent: true };
const KHATA: OrderFacts = { id: "ord_1091", number: 1091, status: "ABANDONED", riskHold: false, totalCents: 450_00, upiRequestId: null, customerName: "Sunita Sharma", contactConsent: true };

const recovered = previewDemoForecast({ recovered: true });
const setAside = previewDemoForecast({ recovered: true, setAsideDailyCents: 1_000_00 });
const start = previewDemoForecast();

const ctx = (over: Partial<GuardContext> = {}): GuardContext => ({
  order: SHUBH,
  orderMissing: false,
  upi: { kind: "NO_UPI_REQUEST" },
  remindersLast48h: 0,
  duplicate: false,
  forecast: { kind: "NOT_NEEDED" },
  spentLast7DaysCents: 0,
  ...over,
});
const ready = (before = recovered, after = setAside): GuardContext["forecast"] => ({ kind: "READY", before, after });

const base = {
  storeId: "st_test",
  proposedBy: { kind: "OWNER" as const },
  sequence: 1,
  draftText: null,
  createdAt: AT.decidedAt,
  demoDate: TODAY,
};
const reminder = (over: Partial<ActionProposal> = {}): ActionProposal => ({
  ...base,
  id: "prop_reminder",
  type: "SEND_REMINDER",
  target: { kind: "ORDER", id: "ord_1090", label: "Order #1090, Shubh Vivah Caterers" },
  amountCents: 48_000_00,
  proposedBy: { kind: "AGENT", agent: "RECOVERY" },
  idempotencyKey: "run_a:SEND_REMINDER:ord_1090:1",
  params: { orderId: "ord_1090", customerId: "cust_1", channel: "SIMULATED_OUTBOX" },
  ...over,
} as ActionProposal);
const khataReminder = (): ActionProposal => reminder({ id: "prop_khata", target: { kind: "ORDER", id: "ord_1091", label: "Order #1091, Sunita Sharma" }, amountCents: 450_00, idempotencyKey: "run_a:SEND_REMINDER:ord_1091:1", params: { orderId: "ord_1091", customerId: "cust_2", channel: "SIMULATED_OUTBOX" } } as Partial<ActionProposal>);
const setAsideProposal = (daily: number, endOn = "2026-12-09"): ActionProposal => ({
  ...base,
  id: "prop_set_aside",
  type: "SET_ASIDE",
  target: { kind: "STORE", id: "st_test", label: "Set aside for Thu 10 Dec" },
  amountCents: daily * 7,
  idempotencyKey: "run_a:SET_ASIDE:st_test:1",
  params: { dailyAmountCents: daily, startOn: TODAY, endOn, forDate: "2026-12-10" },
});
const gapLoan = (amountCents: number): ActionProposal => ({
  ...base,
  id: "prop_loan",
  type: "GAP_LOAN",
  target: { kind: "STORE", id: "st_test", label: "Gap loan for Thu 10 Dec" },
  amountCents,
  idempotencyKey: "run_a:GAP_LOAN:st_test:1",
  params: { amountCents, feeCents: Math.round(amountCents * 0.02), repayOn: "2026-12-12" },
});
const refund: ActionProposal = {
  ...base,
  id: "prop_refund",
  type: "REFUND",
  target: { kind: "ORDER", id: "ord_1090", label: "Order #1090" },
  amountCents: 420_00,
  idempotencyKey: "run_a:REFUND:ord_1090:1",
  params: { orderId: "ord_1090", utr: "612345678901" },
};
const hold: ActionProposal = {
  ...base,
  id: "prop_hold",
  type: "HOLD_ORDER",
  target: { kind: "ORDER", id: "ord_1095", label: "Order #1095, Rohit Malhotra" },
  amountCents: 24_000_00,
  proposedBy: { kind: "AGENT", agent: "RISK" },
  idempotencyKey: "run_a:HOLD_ORDER:ord_1095:1",
  params: { orderId: "ord_1095", riskFlagIds: [] },
};

const askSupplier: ActionProposal = {
  ...base,
  id: "prop_ask",
  type: "ASK_SUPPLIER",
  target: { kind: "PAYEE", id: "payee_doodh", label: "Doodhwala Dairy" },
  amountCents: 60_000_00,
  proposedBy: { kind: "AGENT", agent: "RECOVERY" },
  idempotencyKey: "run_a:ASK_SUPPLIER:payee_doodh:1",
  params: { payeeId: "payee_doodh", dueId: "due_1", message: "Namaste Doodhwala Dairy, could we pay a few days later?" },
};

const rule = (p: ActionProposal, c: GuardContext, id: RuleId) => runRules(p, c).find((r) => r.id === id)!;
const outcomes = (p: ActionProposal, c: GuardContext): RuleOutcome[] => runRules(p, c).map((r) => r.outcome);

describe("rule 1: already paid", () => {
  it("passes for an order nobody has paid", () => {
    expect(rule(reminder(), ctx(), "ALREADY_PAID")).toMatchObject({ outcome: "PASS", reason: "Order #1090 hasn't been paid." });
    expect(rule(reminder(), ctx({ upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "FAILED", utr: null } }), "ALREADY_PAID").reason).toBe(
      "UPI shows order #1090 not paid yet.",
    );
  });
  it("blocks when UPI shows it paid (or refunded), or our order record does", () => {
    expect(rule(reminder(), ctx({ upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "PAID", utr: "612345678901" } }), "ALREADY_PAID")).toMatchObject({
      outcome: "FAIL",
      onFail: "BLOCK",
      reason: "UPI shows order #1090 already paid (UTR 612345678901).",
    });
    expect(rule(reminder(), ctx({ upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "REFUNDED", utr: "612345678901" } }), "ALREADY_PAID").outcome).toBe("FAIL");
    expect(rule(reminder(), ctx({ order: { ...SHUBH, status: "PAID" } }), "ALREADY_PAID").outcome).toBe("FAIL");
  });
  it("blocks when the UPI records can't be checked (fails closed)", () => {
    expect(rule(reminder(), ctx({ upi: { kind: "UNREACHABLE", upiRequestId: "SIM-UPI-A1" } }), "ALREADY_PAID")).toMatchObject({
      outcome: "FAIL",
      reason: "Couldn't check the UPI payments for order #1090, so it's stopped to be safe.",
    });
  });
});

describe("rule 2: consent", () => {
  it("passes when the customer agreed to be contacted", () => {
    expect(rule(reminder(), ctx(), "CONSENT")).toMatchObject({ outcome: "PASS", reason: "Shubh Vivah Caterers agreed to hear from the shop." });
  });
  it("blocks when they didn't", () => {
    const kavita = { ...SHUBH, customerName: "Kavita Joshi", contactConsent: false };
    expect(rule(reminder(), ctx({ order: kavita }), "CONSENT")).toMatchObject({ outcome: "FAIL", onFail: "BLOCK", reason: "Kavita Joshi hasn't agreed to hear from the shop." });
  });
});

describe("rule 3: contact frequency", () => {
  it("passes with fewer than 2 reminders in the last 48 hours", () => {
    expect(rule(reminder(), ctx({ remindersLast48h: 1 }), "CONTACT_FREQUENCY")).toMatchObject({ outcome: "PASS" });
  });
  it("blocks the third reminder, and when the count can't be checked", () => {
    expect(rule(reminder(), ctx({ remindersLast48h: 2 }), "CONTACT_FREQUENCY")).toMatchObject({
      outcome: "FAIL",
      reason: "Shubh Vivah Caterers already got 2 reminders about order #1090 in the last 48 hours.",
    });
    expect(rule(reminder(), ctx({ remindersLast48h: null }), "CONTACT_FREQUENCY").outcome).toBe("FAIL");
  });
});

describe("rule 4: risk hold", () => {
  it("passes for an order that isn't held", () => {
    expect(rule(refund, ctx(), "RISK_HOLD")).toMatchObject({ outcome: "PASS", reason: "Order #1090 isn't on risk hold." });
  });
  it("asks the owner when the order is held", () => {
    expect(rule(reminder(), ctx({ order: { ...SHUBH, riskHold: true } }), "RISK_HOLD")).toMatchObject({ outcome: "FAIL", onFail: "ESCALATE" });
  });
});

describe("rule 5: duplicate action", () => {
  it("passes the first time, blocks a repeat, and blocks when it can't check", () => {
    expect(rule(reminder(), ctx(), "DUPLICATE").outcome).toBe("PASS");
    expect(rule(reminder(), ctx({ duplicate: true }), "DUPLICATE")).toMatchObject({ outcome: "FAIL", onFail: "BLOCK" });
    expect(rule(reminder(), ctx({ duplicate: null }), "DUPLICATE").outcome).toBe("FAIL");
  });
});

describe("rule 6: minimum balance", () => {
  it("passes when no day ends lower and below the minimum", () => {
    expect(rule(setAsideProposal(1_000_00), ctx({ forecast: ready() }), "MINIMUM_BALANCE")).toMatchObject({
      outcome: "PASS",
      reason: "Every day stays at or above your ₹50,000.00 minimum.",
    });
  });
  it("passes when a day is already short but the action doesn't make it worse", () => {
    expect(rule(gapLoan(7_000_00), ctx({ forecast: ready(start, start) }), "MINIMUM_BALANCE")).toMatchObject({
      outcome: "PASS",
      reason: "Thu 10 Dec is already short, and this doesn't make it worse.",
    });
  });
  it("blocks when a day would end lower than before and below the minimum", () => {
    expect(rule(gapLoan(7_000_00), ctx({ forecast: ready(recovered, start) }), "MINIMUM_BALANCE")).toMatchObject({
      outcome: "FAIL",
      onFail: "BLOCK",
      reason: "It would leave Thu 10 Dec at ₹43,000.00, below your ₹50,000.00 minimum.",
    });
  });
  it("blocks when the forecast can't be worked out (fails closed)", () => {
    expect(rule(gapLoan(7_000_00), ctx({ forecast: { kind: "FAILED" } }), "MINIMUM_BALANCE").outcome).toBe("FAIL");
  });
});

describe("rule 7: set-aside cap", () => {
  it("passes within 30% of every day's expected sales, up to the exact paisa", () => {
    expect(rule(setAsideProposal(1_000_00), ctx({ forecast: ready() }), "SET_ASIDE_CAP")).toMatchObject({
      outcome: "PASS",
      reason: "₹1,000.00 a day is within 30% of each day's expected sales (lowest: Fri 4 Dec, ₹18,880.38).",
    });
    // 30% of ₹18,880.38 is ₹5,664.114.
    expect(rule(setAsideProposal(5_664_11), ctx({ forecast: ready() }), "SET_ASIDE_CAP").outcome).toBe("PASS");
  });
  it("blocks a day over 30%, and days outside the forecast", () => {
    expect(rule(setAsideProposal(5_664_12), ctx({ forecast: ready() }), "SET_ASIDE_CAP")).toMatchObject({
      outcome: "FAIL",
      reason: "₹5,664.12 a day is more than 30% of Fri 4 Dec's expected sales (₹18,880.38).",
    });
    expect(rule(setAsideProposal(1_000_00, "2027-01-10"), ctx({ forecast: ready() }), "SET_ASIDE_CAP").outcome).toBe("FAIL");
  });
});

describe("rule 8: owner approval", () => {
  it("passes up to and including ₹10,000", () => {
    expect(rule(reminder({ amountCents: 10_000_00 }), ctx(), "OWNER_APPROVAL")).toMatchObject({ outcome: "PASS", reason: "₹10,000.00 is within the ₹10,000.00 tmrw may do without asking you." });
  });
  it("asks the owner above ₹10,000, and always for loans, moved payments and refunds", () => {
    expect(rule(reminder({ amountCents: 10_000_01 }), ctx(), "OWNER_APPROVAL")).toMatchObject({ outcome: "FAIL", onFail: "ESCALATE" });
    expect(rule(gapLoan(100_00), ctx({ forecast: ready() }), "OWNER_APPROVAL").reason).toBe("Loans always need your OK.");
    expect(rule(refund, ctx({ forecast: ready() }), "OWNER_APPROVAL").reason).toBe("Refunds always need your OK.");
  });
});

describe("rule 9: total spending", () => {
  const payGas = (amountCents: number): ActionProposal => ({
    ...base,
    id: "prop_pay",
    type: "PAY_SUPPLIER",
    target: { kind: "PAYEE", id: "gas", label: "Jwala Gas Agency" },
    amountCents,
    idempotencyKey: "run_a:PAY_SUPPLIER:gas:1",
    params: { payeeId: "gas", dueId: null },
  });

  it("passes while the week's spending stays at or under ₹50,000, counting this action", () => {
    expect(rule(payGas(9_000_00), ctx({ spentLast7DaysCents: 41_000_00, forecast: ready() }), "TOTAL_SPENDING")).toMatchObject({
      outcome: "PASS",
      reason: "With this one, ₹50,000.00 has gone out in 7 days. The limit is ₹50,000.00.",
    });
  });

  it("asks the owner when many small actions add up past ₹50,000, even though each is under ₹10,000", () => {
    const small = payGas(9_000_00);
    const r = rule(small, ctx({ spentLast7DaysCents: 45_000_00, forecast: ready() }), "TOTAL_SPENDING");
    expect(r).toMatchObject({ outcome: "FAIL", onFail: "ESCALATE", reason: "With this one, ₹54,000.00 has gone out in 7 days. The limit is ₹50,000.00, so you decide." });
    expect(rule(small, ctx({ spentLast7DaysCents: 45_000_00, forecast: ready() }), "OWNER_APPROVAL").outcome).toBe("PASS");
    expect(judge(small, ctx({ spentLast7DaysCents: 45_000_00, forecast: ready() }), AT)).toMatchObject({ decision: "ESCALATE", headlineRule: "TOTAL_SPENDING" });
  });

  it("asks the owner when the total can't be added up (fails safe), and doesn't apply to reminders, set-asides or holds", () => {
    expect(rule(payGas(1_000_00), ctx({ spentLast7DaysCents: null, forecast: ready() }), "TOTAL_SPENDING").outcome).toBe("FAIL");
    for (const p of [reminder(), setAsideProposal(1_000_00), hold]) expect(rule(p, ctx({ spentLast7DaysCents: 99_999_00 }), "TOTAL_SPENDING").outcome).toBe("N/A");
  });
});

describe("which rules apply", () => {
  it("marks rules that don't apply as N/A, in order, all 9 every time", () => {
    expect(outcomes(khataReminder(), ctx({ order: KHATA }))).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS", "N/A", "N/A", "PASS", "N/A"]);
    expect(outcomes(hold, ctx())).toEqual(["N/A", "N/A", "N/A", "N/A", "PASS", "N/A", "N/A", "FAIL", "N/A"]);
    expect(runRules(hold, ctx())[0]!.reason).toBe("Doesn't apply to a hold.");
    expect(runRules(refund, ctx({ forecast: ready() })).map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("asking a supplier for more time", () => {
  it("always needs the owner's OK, however small the bill", () => {
    expect(rule(askSupplier, ctx({ order: null }), "OWNER_APPROVAL")).toMatchObject({
      outcome: "FAIL",
      onFail: "ESCALATE",
      reason: "Asking a supplier always needs your OK.",
    });
    expect(rule({ ...askSupplier, amountCents: 100_00 } as ActionProposal, ctx({ order: null }), "OWNER_APPROVAL").outcome).toBe("FAIL");
  });

  it("counts messages to this supplier in the last 48 hours (rule 3 supplier branch), failing closed on null", () => {
    expect(rule(askSupplier, ctx({ order: null, supplierMessagesLast48h: 0 }), "CONTACT_FREQUENCY")).toMatchObject({
      outcome: "PASS",
      reason: "No messages to Doodhwala Dairy in the last 48 hours.",
    });
    expect(rule(askSupplier, ctx({ order: null, supplierMessagesLast48h: 1 }), "CONTACT_FREQUENCY")).toMatchObject({
      outcome: "PASS",
      reason: "1 message to Doodhwala Dairy in the last 48 hours. The most is 2.",
    });
    expect(rule(askSupplier, ctx({ order: null, supplierMessagesLast48h: 2 }), "CONTACT_FREQUENCY")).toMatchObject({
      outcome: "FAIL",
      onFail: "BLOCK",
      reason: "Doodhwala Dairy already got 2 messages in the last 48 hours.",
    });
    expect(rule(askSupplier, ctx({ order: null, supplierMessagesLast48h: null }), "CONTACT_FREQUENCY").outcome).toBe("FAIL");
  });

  it("escalates to the owner and applies only rules 3, 5 and 8", () => {
    const c = ctx({ order: null, supplierMessagesLast48h: 0 });
    expect(outcomes(askSupplier, c)).toEqual(["N/A", "N/A", "PASS", "N/A", "PASS", "N/A", "N/A", "FAIL", "N/A"]);
    expect(judge(askSupplier, c, AT)).toMatchObject({ decision: "ESCALATE", headlineRule: "OWNER_APPROVAL" });
  });

  it("blocks a third supplier message in 48 hours even though the owner would have approved", () => {
    const c = ctx({ order: null, supplierMessagesLast48h: 2 });
    expect(judge(askSupplier, c, AT)).toMatchObject({ decision: "BLOCK", headlineRule: "CONTACT_FREQUENCY" });
  });
});

describe("the decision", () => {
  it("BLOCK beats ESCALATE beats APPROVE, headed by the lowest-numbered rule behind it", () => {
    const results = runRules(reminder(), ctx({ order: { ...SHUBH, riskHold: true, contactConsent: false }, remindersLast48h: 2 }));
    expect(results.filter((r) => r.outcome === "FAIL").map((r) => r.number)).toEqual([2, 3, 4, 8]);
    expect(decide(results)).toMatchObject({ decision: "BLOCK", headlineRule: "CONSENT" });
    expect(decide(runRules(reminder(), ctx({ order: { ...SHUBH, riskHold: true } })))).toMatchObject({
      decision: "ESCALATE",
      headlineRule: "RISK_HOLD",
    });
    expect(decide(runRules(khataReminder(), ctx({ order: KHATA })))).toEqual({ decision: "APPROVE", headlineRule: null, headlineReason: "Every rule passed." });
  });

  it("lists the UPI request it checked, and its UTR once paid", () => {
    expect(judge(reminder(), ctx({ upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "CREATED", utr: null } }), AT).paymentIdsChecked).toEqual(["SIM-UPI-A1"]);
    expect(judge(reminder(), ctx({ upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "PAID", utr: "612345678901" } }), AT).paymentIdsChecked).toEqual(["SIM-UPI-A1", "612345678901"]);
  });
});

describe("the demo story's decisions", () => {
  it("step 2: the reminder to Shubh Vivah Caterers about ₹48,000 waits for Lakshmi's OK: a big customer", () => {
    expect(judge(reminder(), ctx(), AT)).toMatchObject({
      decision: "ESCALATE",
      headlineRule: "OWNER_APPROVAL",
      headlineReason: "A reminder about ₹48,000.00 is more than ₹10,000.00, so you see it before it goes.",
    });
  });

  it("a small khata reminder goes ahead on its own", () => {
    expect(judge(khataReminder(), ctx({ order: KHATA }), AT)).toMatchObject({ decision: "APPROVE", headlineRule: null });
  });

  it("Kavita Joshi never allowed contact, so her reminder is blocked", () => {
    const kavita: OrderFacts = { ...KHATA, customerName: "Kavita Joshi", contactConsent: false, totalCents: 420_00 };
    expect(judge(khataReminder(), ctx({ order: kavita }), AT)).toMatchObject({ decision: "BLOCK", headlineRule: "CONSENT" });
  });

  it("step 4: a second reminder after Shubh Vivah paid is blocked, and Already paid is the only blocking rule", () => {
    const second = reminder({ id: "prop_reminder_2", sequence: 2, idempotencyKey: "run_a:SEND_REMINDER:ord_1090:2" });
    const paid = ctx({ order: { ...SHUBH, status: "PAID", upiRequestId: "SIM-UPI-A1" }, upi: { kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "PAID", utr: "612345678901" }, remindersLast48h: 1 });
    const d = judge(second, paid, AT);
    expect(d).toMatchObject({ decision: "BLOCK", headlineRule: "ALREADY_PAID", headlineReason: "UPI shows order #1090 already paid (UTR 612345678901).", paymentIdsChecked: ["SIM-UPI-A1", "612345678901"] });
    expect(d.rules.filter((r) => r.outcome === "FAIL" && r.onFail === "BLOCK").map((r) => r.id)).toEqual(["ALREADY_PAID"]);
  });

  it("setting aside ₹1,000 a day (₹7,000) is approved", () => {
    const d = judge(setAsideProposal(1_000_00), ctx({ order: null, forecast: ready() }), AT);
    expect(d).toMatchObject({ decision: "APPROVE" });
    expect(d.rules.map((r) => r.outcome)).toEqual(["N/A", "N/A", "N/A", "N/A", "PASS", "PASS", "PASS", "PASS", "N/A"]);
  });

  it("the ₹7,000 gap loan always waits for the owner, however small", () => {
    for (const amount of [100_00, 7_000_00]) {
      expect(judge(gapLoan(amount), ctx({ order: null, forecast: ready(start, start) }), AT)).toMatchObject({
        decision: "ESCALATE",
        headlineRule: "OWNER_APPROVAL",
        headlineReason: "Loans always need your OK.",
      });
    }
  });
});

describe("the re-check before an approved action runs", () => {
  it("ignores ESCALATE rules and returns the first BLOCK rule that now fails", () => {
    expect(recheckBlockingRules(reminder(), ctx({ order: { ...SHUBH, riskHold: true } }))).toBeNull();
    expect(recheckBlockingRules(reminder(), ctx({ order: { ...SHUBH, status: "PAID" }, remindersLast48h: 2 }))?.id).toBe("ALREADY_PAID");
  });
});
