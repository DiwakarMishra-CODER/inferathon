import type { ActionProposal, ActionType, Cents, Decision, Forecast, GuardDecision, IsoDate, IsoDateTime, OrderStatus, RuleId, RuleOutcome, RuleResult } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatCents } from "@/lib/shared/money";

/**
 * The Margin Guard's 9 rules (AGENTS.md section 4). Pure: (proposal, context) -> PASS | FAIL | N/A with a plain reason.
 * The context loader (context.ts) gathers the facts first. Anything it couldn't check arrives as "unknown", and the
 * rule FAILS: the Guard fails closed.
 */

/** The owner's line for "goes ahead on its own" (rule 8): ₹10,000. */
export const OWNER_APPROVAL_LIMIT_CENTS: Cents = 10_000_00;
/** A set-aside may keep at most this share of a day's expected sales (rule 7), as tenths: 3 = 30%. */
const SET_ASIDE_CAP_TENTHS = 3;
const MAX_REMINDERS_48H = 2;
/** Rule 9: money out through supplier payments, refunds and loans in any 7 days before the owner is asked: ₹50,000. */
export const SPENDING_LIMIT_CENTS: Cents = 50_000_00;
export const SPENDING_WINDOW_DAYS = 7;

export interface OrderFacts {
  id: string;
  number: number;
  status: OrderStatus;
  riskHold: boolean;
  totalCents: Cents;
  upiRequestId: string | null;
  customerName: string;
  contactConsent: boolean;
}

/** What the UPI payment records say about the order's latest payment request (rule 1). */
export type UpiFacts =
  | { kind: "NOT_NEEDED" }
  /** The order has never had a UPI payment request, so there is nothing to check. */
  | { kind: "NO_UPI_REQUEST" }
  | { kind: "CHECKED"; upiRequestId: string; status: "CREATED" | "PAID" | "FAILED" | "DECLINED" | "REFUNDED"; utr: string | null }
  | { kind: "UNREACHABLE"; upiRequestId: string };

export type ForecastFacts =
  | { kind: "NOT_NEEDED" }
  | { kind: "READY"; before: Forecast; after: Forecast }
  | { kind: "FAILED" };

/** Everything the rules need to know, gathered by the loader. `null` means "couldn't be checked". */
export interface GuardContext {
  /** The order the action is about (reminders, refunds, holds). Null when it doesn't apply or wasn't found. */
  order: OrderFacts | null;
  /** True when the action names an order that couldn't be found. */
  orderMissing: boolean;
  upi: UpiFacts;
  remindersLast48h: number | null;
  /** Contact count in the last 48h for ASK_SUPPLIER (per payee). Optional for older callers. */
  supplierMessagesLast48h?: number | null;
  /** Another proposal already uses this idempotency key. */
  duplicate: boolean | null;
  forecast: ForecastFacts;
  /** Rule 9: what supplier payments, refunds and loans moved or asked for in the last 7 days, not counting this one. */
  spentLast7DaysCents: number | null;
}

interface RuleDef {
  number: number;
  id: RuleId;
  name: string;
  onFail: "BLOCK" | "ESCALATE";
  appliesTo: readonly ActionType[] | "ALL";
  check: (proposal: ActionProposal, ctx: GuardContext) => [Exclude<RuleOutcome, "N/A">, string];
}

const ACTION_NOUN: Record<ActionType, string> = {
  SEND_REMINDER: "a reminder",
  SET_ASIDE: "a set-aside",
  MOVE_PAYMENT: "moving a payment",
  GAP_LOAN: "a loan",
  PAY_SUPPLIER: "paying a supplier",
  REFUND: "a refund",
  HOLD_ORDER: "a hold",
  ASK_SUPPLIER: "asking a supplier",
};

const ALWAYS_ASK: Partial<Record<ActionType, string>> = {
  GAP_LOAN: "Loans always need your OK.",
  MOVE_PAYMENT: "Moving a payment always needs your OK.",
  REFUND: "Refunds always need your OK.",
  ASK_SUPPLIER: "Asking a supplier always needs your OK.",
};

const SAFETY = "so it's stopped to be safe.";
const orderName = (o: OrderFacts) => `order #${o.number}`;

export const RULES: readonly RuleDef[] = [
  {
    number: 1,
    id: "ALREADY_PAID",
    name: "Already paid",
    onFail: "BLOCK",
    appliesTo: ["SEND_REMINDER"],
    check: (_p, { order, upi }) => {
      if (!order) return ["FAIL", `Couldn't find the order to check, ${SAFETY}`];
      if (upi.kind === "UNREACHABLE") return ["FAIL", `Couldn't check the UPI payments for ${orderName(order)}, ${SAFETY}`];
      if (order.status !== "PARTIALLY_PAID" && upi.kind === "CHECKED" && (upi.status === "PAID" || upi.status === "REFUNDED")) {
        return ["FAIL", `UPI shows ${orderName(order)} already paid${upi.utr ? ` (UTR ${upi.utr})` : ""}.`];
      }
      if (order.status === "PAID" || order.status === "REFUNDED") return ["FAIL", `${cap(orderName(order))} is already paid.`];
      if (order.status === "PARTIALLY_PAID") return ["PASS", `${orderName(order)} still has an unpaid balance after a part payment.`];
      if (upi.kind === "CHECKED") return ["PASS", `UPI shows ${orderName(order)} not paid yet.`];
      return ["PASS", `${cap(orderName(order))} hasn't been paid.`];
    },
  },
  {
    number: 2,
    id: "CONSENT",
    name: "Consent",
    onFail: "BLOCK",
    appliesTo: ["SEND_REMINDER"],
    check: (_p, { order }) => {
      if (!order) return ["FAIL", `Couldn't find the customer to check, ${SAFETY}`];
      return order.contactConsent
        ? ["PASS", `${order.customerName} agreed to hear from the shop.`]
        : ["FAIL", `${order.customerName} hasn't agreed to hear from the shop.`];
    },
  },
  {
    number: 3,
    id: "CONTACT_FREQUENCY",
    name: "Contact frequency",
    onFail: "BLOCK",
    appliesTo: ["SEND_REMINDER", "ASK_SUPPLIER"],
    check: (p, ctx) => {
      if (p.type === "ASK_SUPPLIER") {
        const raw = ctx.supplierMessagesLast48h !== undefined ? ctx.supplierMessagesLast48h : ctx.remindersLast48h;
        const sent = raw === undefined ? 0 : raw;
        if (sent === null) return ["FAIL", `Couldn't count recent messages to this supplier, ${SAFETY}`];
        const who = p.target.label;
        if (sent >= MAX_REMINDERS_48H) return ["FAIL", `${who} already got ${sent} messages in the last 48 hours.`];
        if (sent === 0) return ["PASS", `No messages to ${who} in the last 48 hours.`];
        return ["PASS", `1 message to ${who} in the last 48 hours. The most is ${MAX_REMINDERS_48H}.`];
      }
      const { order, remindersLast48h: sent } = ctx;
      if (!order || sent === null) return ["FAIL", `Couldn't count recent reminders, ${SAFETY}`];
      if (sent >= MAX_REMINDERS_48H) return ["FAIL", `${order.customerName} already got ${sent} reminders about ${orderName(order)} in the last 48 hours.`];
      if (sent === 0) return ["PASS", `No reminders about ${orderName(order)} in the last 48 hours.`];
      return ["PASS", `1 reminder about ${orderName(order)} in the last 48 hours. The most is ${MAX_REMINDERS_48H}.`];
    },
  },
  {
    number: 4,
    id: "RISK_HOLD",
    name: "Risk hold",
    onFail: "ESCALATE",
    appliesTo: ["SEND_REMINDER", "REFUND"],
    check: (_p, { order }) => {
      if (!order) return ["FAIL", "Couldn't find the order to check for a risk hold, so you decide."];
      return order.riskHold ? ["FAIL", `${cap(orderName(order))} is on risk hold, so you decide.`] : ["PASS", `${cap(orderName(order))} isn't on risk hold.`];
    },
  },
  {
    number: 5,
    id: "DUPLICATE",
    name: "Duplicate action",
    onFail: "BLOCK",
    appliesTo: "ALL",
    check: (_p, { duplicate }) => {
      if (duplicate === null) return ["FAIL", `Couldn't check for an earlier copy, ${SAFETY}`];
      return duplicate
        ? ["FAIL", "This exact action was already asked for. Asking twice doesn't do it twice."]
        : ["PASS", "This action hasn't been asked for before."];
    },
  },
  {
    number: 6,
    id: "MINIMUM_BALANCE",
    name: "Minimum balance",
    onFail: "BLOCK",
    appliesTo: ["PAY_SUPPLIER", "REFUND", "MOVE_PAYMENT", "GAP_LOAN", "SET_ASIDE"],
    check: (_p, { forecast }) => {
      if (forecast.kind !== "READY") return ["FAIL", `Couldn't work out the forecast with this change, ${SAFETY}`];
      const { before, after } = forecast;
      const minimum = after.minimumBalanceCents;
      const beforeByDate = new Map(before.days.map((d) => [d.date, d.closingCents]));
      const worse = after.days.find((d) => d.closingCents < minimum && d.closingCents < (beforeByDate.get(d.date) ?? Number.POSITIVE_INFINITY));
      if (worse) return ["FAIL", `It would leave ${formatDay(worse.date)} at ${formatCents(worse.closingCents)}, below your ${formatCents(minimum)} minimum.`];
      const short = after.days.find((d) => d.closingCents < minimum);
      if (short) return ["PASS", `${formatDay(short.date)} is already short, and this doesn't make it worse.`];
      return ["PASS", `Every day stays at or above your ${formatCents(minimum)} minimum.`];
    },
  },
  {
    number: 7,
    id: "SET_ASIDE_CAP",
    name: "Set-aside cap",
    onFail: "BLOCK",
    appliesTo: ["SET_ASIDE"],
    check: (p, { forecast }) => {
      if (p.type !== "SET_ASIDE") return ["FAIL", "Not a set-aside."];
      if (forecast.kind !== "READY") return ["FAIL", `Couldn't work out each day's expected sales, ${SAFETY}`];
      const { dailyAmountCents: daily, startOn, endOn } = p.params;
      const window = forecast.before.days.filter((d) => d.date >= startOn && d.date <= endOn);
      if (window.length === 0 || window.at(-1)!.date !== endOn || window[0]!.date !== startOn) {
        return ["FAIL", `Can't check days outside the 30-day forecast, ${SAFETY}`];
      }
      const over = window.find((d) => daily * 10 > d.expectedInCents * SET_ASIDE_CAP_TENTHS);
      if (over) {
        return ["FAIL", `${formatCents(daily)} a day is more than 30% of ${formatDay(over.date)}'s expected sales (${formatCents(over.expectedInCents)}).`];
      }
      const lowest = [...window].sort((a, b) => a.expectedInCents - b.expectedInCents)[0]!;
      return ["PASS", `${formatCents(daily)} a day is within 30% of each day's expected sales (lowest: ${formatDay(lowest.date)}, ${formatCents(lowest.expectedInCents)}).`];
    },
  },
  {
    number: 8,
    id: "OWNER_APPROVAL",
    name: "Owner approval",
    onFail: "ESCALATE",
    appliesTo: "ALL",
    check: (p) => {
      const always = ALWAYS_ASK[p.type];
      if (always) return ["FAIL", always];
      const amount = formatCents(p.amountCents);
      const limit = formatCents(OWNER_APPROVAL_LIMIT_CENTS);
      if (p.amountCents > OWNER_APPROVAL_LIMIT_CENTS) {
        // A big order is a big customer: the owner sees the reminder before it goes.
        if (p.type === "SEND_REMINDER") return ["FAIL", `A reminder about ${amount} is more than ${limit}, so you see it before it goes.`];
        return ["FAIL", `${amount} is more than ${limit}, the most tmrw does without asking you.`];
      }
      return ["PASS", `${amount} is within the ${limit} tmrw may do without asking you.`];
    },
  },
  {
    number: 9,
    id: "TOTAL_SPENDING",
    name: "Total spending",
    onFail: "ESCALATE",
    appliesTo: ["PAY_SUPPLIER", "REFUND", "GAP_LOAN"],
    check: (p, { spentLast7DaysCents: spent }) => {
      if (spent === null) return ["FAIL", "Couldn't add up this week's spending, so you decide."];
      const total = spent + p.amountCents;
      const sofar = `With this one, ${formatCents(total)} has gone out in ${SPENDING_WINDOW_DAYS} days. The limit is ${formatCents(SPENDING_LIMIT_CENTS)}`;
      return total > SPENDING_LIMIT_CENTS ? ["FAIL", `${sofar}, so you decide.`] : ["PASS", `${sofar}.`];
    },
  },
];

function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The UPI request (and its UTR, once paid) that rule 1 looked at, for the receipt. */
export function checkedIds(ctx: Pick<GuardContext, "upi">): string[] {
  const { upi } = ctx;
  if (upi.kind === "UNREACHABLE") return [upi.upiRequestId];
  if (upi.kind === "CHECKED") return upi.utr ? [upi.upiRequestId, upi.utr] : [upi.upiRequestId];
  return [];
}

/** All 9 rules, in order, each PASS, FAIL or N/A with a plain reason. */
export function runRules(proposal: ActionProposal, ctx: GuardContext): RuleResult[] {
  return RULES.map((rule) => {
    const applies = rule.appliesTo === "ALL" || rule.appliesTo.includes(proposal.type);
    const [outcome, reason]: [RuleOutcome, string] = applies ? rule.check(proposal, ctx) : ["N/A", `Doesn't apply to ${ACTION_NOUN[proposal.type]}.`];
    return { number: rule.number, id: rule.id, name: rule.name, outcome, onFail: rule.onFail, reason };
  });
}

/** BLOCK if any failing rule blocks; otherwise ESCALATE if any fails; otherwise APPROVE. The headline is the lowest-numbered rule behind it. */
export function decide(results: readonly RuleResult[]): { decision: Decision; headlineRule: RuleId | null; headlineReason: string } {
  const failing = results.filter((r) => r.outcome === "FAIL");
  const decision: Decision = failing.some((r) => r.onFail === "BLOCK") ? "BLOCK" : failing.length > 0 ? "ESCALATE" : "APPROVE";
  if (decision === "APPROVE") return { decision, headlineRule: null, headlineReason: "Every rule passed." };
  const headline = failing.filter((r) => r.onFail === decision).sort((a, b) => a.number - b.number)[0]!;
  return { decision, headlineRule: headline.id, headlineReason: headline.reason };
}

/** The whole decision for a proposal, from its context. */
export function judge(proposal: ActionProposal, ctx: GuardContext, at: { decidedAt: IsoDateTime; demoDate: IsoDate }): GuardDecision {
  const rules = runRules(proposal, ctx);
  return {
    proposalId: proposal.id,
    ...decide(rules),
    rules,
    paymentIdsChecked: checkedIds(ctx),
    decidedAt: at.decidedAt,
    demoDate: at.demoDate,
  };
}

/** Just before an owner-approved action runs: only the BLOCK rules count. Returns the first one that now fails, if any. */
export function recheckBlockingRules(proposal: ActionProposal, ctx: GuardContext): RuleResult | null {
  return runRules(proposal, ctx).find((r) => r.onFail === "BLOCK" && r.outcome === "FAIL") ?? null;
}
