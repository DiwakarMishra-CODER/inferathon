import type {
  Cents,
  IsoDate,
  RecoveryCandidate,
  RecoveryPlan,
  RecoveryPlanAction,
  RecoveryPlanOption,
  RecoveryPlanRejection,
  StoreId,
} from "@/types";
import type { ForecastInput } from "@/lib/forecast";
import { addDays, formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { runForecast, withAdjustments, type Adjustment, fixOptionsFrom } from "@/lib/forecast";

export interface RecoveryPlannerCandidate {
  id: string;
  orderId?: string | null;
  payeeId?: string | null;
  dueId?: string | null;
  customerName?: string;
  dueOn?: IsoDate | null;
}

/** A supplier ask already sent for a bill: the planner must not offer to ask again. */
export interface ExcludedSupplierAsk {
  payeeId: string | null;
  dueId: string | null;
  /** RecoveryAction status: WAITING (ask sent, no reply yet), REFUSED or EXPIRED. */
  status?: string | null;
}

/** RecoveryAction statuses that exclude a supplier ask for that (payee, due) from new options. */
export const EXCLUDED_ASK_STATUSES = ["REFUSED", "EXPIRED", "WAITING"] as const;

export interface RecoveryPlannerInput {
  input: ForecastInput;
  candidates?: RecoveryCandidate[];
  unpaidOrders?: Array<{ orderId: string; customerName: string; amountCents: Cents; dueOn: IsoDate | null; contactConsent: boolean; remindersSentLast48h: number }>;
  /**
   * Supplier asks already in flight or already refused/expired, loaded by planRecovery from RecoveryAction
   * rows for this store. Their (payee, due) pairs become `rejected` entries, never options. Existing callers
   * that pass no exclusions get the previous behaviour (empty default), so pure-input tests still work.
   */
  excludedAsks?: readonly ExcludedSupplierAsk[];
  /** Cap on how many atomic strategies may be combined in one option. */
  maxCombine?: number;
}

interface AtomicStrategy {
  id: string;
  title: string;
  detail: string;
  actions: RecoveryPlanAction[];
  adjustments: Adjustment[];
  simulated: boolean;
  costCents: Cents;
}

function countShortDays(days: { state: string }[]): number {
  return days.filter((d) => d.state === "short").length;
}

function minClosing(days: { closingCents: number }[]): Cents {
  return days.reduce((m, d) => Math.min(m, d.closingCents), Number.POSITIVE_INFINITY) as Cents;
}

type ForecastRun = ReturnType<typeof runForecast>;

function runMetrics(input: ForecastInput, adjustments: Adjustment[], base?: ForecastRun) {
  // The base forecast is computed once per plan (in planRecoveryFromInput) and threaded in here: runForecast is
  // pure, so reusing it gives identical outputs to recomputing it for every subset.
  const before = base ?? runForecast(input, 30);
  const afterInput = withAdjustments(input, adjustments);
  const after = runForecast(afterInput, 30);
  const beforeByDate = new Map(before.days.map((d) => [d.date, d.closingCents]));
  const unsafeDay = after.days.find((d) => d.closingCents < input.minimumBalanceCents && d.closingCents < (beforeByDate.get(d.date) ?? Number.POSITIVE_INFINITY));
  return { before, after, unsafeDay: unsafeDay ?? null };
}

function findMoveTarget(input: ForecastInput, dueId: string, baseRun?: ForecastRun): IsoDate | null {
  const base = baseRun ?? runForecast(input, 30);
  const due = input.outs.find((d) => d.id === dueId && d.status !== "PAID");
  if (!due) return null;
  const movableDays = base.days.filter((d) => d.date > due.dueOn).map((d) => d.date);
  for (const toOn of movableDays) {
    try {
      const run = runForecast(withAdjustments(input, [{ kind: "MOVE_DUE", dueId, toOn }]), 30);
      const shortFromDue = run.days.some((d) => d.date >= due.dueOn && d.state === "short");
      const targetDay = run.days.find((d) => d.date === toOn);
      if (shortFromDue) continue;
      if (!targetDay || targetDay.state !== "covered") continue;
      return toOn;
    } catch {
      return null;
    }
  }
  return null;
}

function atomicStrategies(plannerInput: RecoveryPlannerInput, baseRun?: ForecastRun): { strategies: AtomicStrategy[]; rejected: RecoveryPlanRejection[] } {
  const { input } = plannerInput;
  const rejected: RecoveryPlanRejection[] = [];
  const strategies: AtomicStrategy[] = [];

  // 1. Forecast fixes for the first shortfall.
  const fixes = fixOptionsFrom(input);
  for (const fix of fixes) {
    const adjustments: Adjustment[] = [];
    let ok = true;
    let reason = "";
    if (fix.kind === "SET_ASIDE" && fix.dailyAmountCents) {
      adjustments.push({ kind: "SET_ASIDE", dailyAmountCents: fix.dailyAmountCents, startOn: input.today, endOn: addDays(fix.forDate, -1), forDate: fix.forDate });
    } else if (fix.kind === "MOVE_PAYMENT" && fix.dueId && fix.moveToOn) {
      adjustments.push({ kind: "MOVE_DUE", dueId: fix.dueId, toOn: fix.moveToOn });
    } else if (fix.kind === "GAP_LOAN") {
      adjustments.push({ kind: "GAP_LOAN", id: fix.id, amountCents: fix.amountCents, feeCents: fix.loanFeeCents ?? 0, receivedOn: input.today, repayOn: fix.repayOn ?? fix.forDate });
    } else {
      ok = false;
      reason = "Fix option has no usable adjustment.";
    }
    if (ok) {
      strategies.push({
        id: fix.id,
        title: fix.title,
        detail: fix.detail,
        actions: [
          {
            kind: fix.kind === "SET_ASIDE" ? "SET_ASIDE" : fix.kind === "MOVE_PAYMENT" ? "MOVE_PAYMENT" : "GAP_LOAN",
            label: fix.title,
            amountCents: fix.amountCents,
            targetId: fix.dueId,
            payeeId: null,
            orderId: null,
            dueId: fix.dueId,
            simulated: fix.simulated,
          },
        ],
        adjustments,
        simulated: fix.simulated,
        costCents: fix.kind === "GAP_LOAN" ? (fix.loanFeeCents ?? 0) : 0,
      });
    } else {
      rejected.push({ id: fix.id, title: fix.title, reason });
    }
  }

  // 2. Customer reminders: assume the unpaid order is paid on its due day.
  const unpaid = plannerInput.unpaidOrders ?? [];
  for (const o of unpaid) {
    if (!o.contactConsent) {
      rejected.push({ id: `remind_${o.orderId}`, title: `Remind ${o.customerName}`, reason: `${o.customerName} hasn't agreed to be contacted.` });
      continue;
    }
    if (o.remindersSentLast48h >= 2) {
      rejected.push({ id: `remind_${o.orderId}`, title: `Remind ${o.customerName}`, reason: `${o.customerName} already got 2 reminders in the last 48 hours.` });
      continue;
    }
    const date = o.dueOn ?? input.today;
    strategies.push({
      id: `remind_${o.orderId}`,
      title: `Remind ${o.customerName} about the ${formatRupees(o.amountCents)} they owe`,
      detail: `A reminder with a UPI link. Assumes ${o.customerName} pays in full if reminded.`,
      actions: [
        {
          kind: "REMIND_CUSTOMER",
          label: `Remind ${o.customerName}`,
          amountCents: o.amountCents,
          targetId: o.orderId,
          payeeId: null,
          orderId: o.orderId,
          dueId: null,
          simulated: false,
        },
      ],
      adjustments: [{ kind: "EXTRA_IN", date, amountCents: o.amountCents }],
      simulated: false,
      costCents: 0,
    });
  }

  // 3. Supplier asks: move a supplier's bill later, after asking them. Only suppliers: staff pay, rent and other bills
  // aren't asked to wait, and an auto-debit leaves on its day whatever anyone agrees.
  const movable = input.outs.filter((d) => d.status !== "PAID" && d.kind === "SUPPLIER" && !d.autoDebit);
  const excludedAsks = plannerInput.excludedAsks ?? [];
  for (const due of movable) {
    // A bill (payee + due) already asked about is never offered again: WAITING means an ask is already with the
    // supplier, REFUSED/EXPIRED means asking again now would ignore their answer or the expired window. A legacy
    // row without a dueId excludes that payee's bills; a row with a dueId excludes only that bill.
    const excluded = excludedAsks.find((e) => (e.dueId ? e.dueId === due.id : e.payeeId === due.payeeId));
    if (excluded) {
      const reason =
        excluded.status === "WAITING"
          ? `Already asked ${due.payeeName} to wait on this ${formatRupees(due.amountCents)} bill; waiting for their reply.`
          : excluded.status === "REFUSED"
            ? `${due.payeeName} already refused to wait on this ${formatRupees(due.amountCents)} bill.`
            : excluded.status === "EXPIRED"
              ? `The ask to ${due.payeeName} about this ${formatRupees(due.amountCents)} bill has expired.`
              : `${due.payeeName} was already asked to wait on this ${formatRupees(due.amountCents)} bill.`;
      rejected.push({ id: `ask_${due.id}`, title: `Ask ${due.payeeName} for more time`, reason });
      continue;
    }
    const toOn = findMoveTarget(input, due.id, baseRun);
    if (!toOn) {
      rejected.push({ id: `ask_${due.id}`, title: `Ask ${due.payeeName} for more time`, reason: `No later day in the 30-day forecast covers ${due.payeeName}'s ${formatRupees(due.amountCents)}.` });
      continue;
    }
    strategies.push({
      id: `ask_${due.id}`,
      title: `Ask ${due.payeeName} to take ${formatDay(due.dueOn)}'s ${formatRupees(due.amountCents)} on ${formatDay(toOn)}`,
      detail: `If they agree, the ${formatRupees(due.amountCents)} for ${due.label} moves from ${formatDay(due.dueOn)} to ${formatDay(toOn)}.`,
      actions: [
        {
          kind: "ASK_SUPPLIER",
          label: `Ask ${due.payeeName}`,
          amountCents: due.amountCents,
          targetId: due.payeeId,
          payeeId: due.payeeId,
          orderId: null,
          dueId: due.id,
          simulated: true,
          requestedOn: toOn,
          originalDueOn: due.dueOn,
          payeeName: due.payeeName,
        },
      ],
      adjustments: [{ kind: "MOVE_DUE", dueId: due.id, toOn }],
      simulated: true,
      costCents: 0,
    });
  }

  return { strategies, rejected };
}

function adjustmentSignature(adj: Adjustment[]): string {
  return JSON.stringify(adj.map((a) => ({ ...a })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

export function planRecoveryFromInput(plannerInput: RecoveryPlannerInput): RecoveryPlan {
  const { input } = plannerInput;
  const maxCombine = plannerInput.maxCombine ?? 3;
  const base = runForecast(input, 30);
  const baseShortDays = countShortDays(base.days);
  const baseMin = minClosing(base.days);

  const { strategies: atomics, rejected: baseRejected } = atomicStrategies(plannerInput, base);
  const rejected: RecoveryPlanRejection[] = [...baseRejected];

  // Enumerate subsets of atomic strategies (size 1..maxCombine).
  const seen = new Set<string>();
  const options: RecoveryPlanOption[] = [];

  function evaluateSubset(subset: AtomicStrategy[]) {
    const adjustments = subset.flatMap((s) => s.adjustments);
    // Reject if two strategies move the same due.
    const movedDueIds = adjustments.filter((a) => a.kind === "MOVE_DUE").map((a) => (a as { dueId: string }).dueId);
    if (new Set(movedDueIds).size !== movedDueIds.length) {
      rejected.push({ id: subset.map((s) => s.id).join("+"), title: subset.map((s) => s.title).join(" + "), reason: "Two strategies move the same payment, so they can't both run." });
      return;
    }
    // One request per supplier: asking the same supplier to wait on two bills at once reads as two favours.
    const asked = subset.flatMap((s) => s.actions).filter((a) => a.kind === "ASK_SUPPLIER").map((a) => a.payeeId);
    if (new Set(asked).size !== asked.length) {
      rejected.push({ id: subset.map((s) => s.id).join("+"), title: subset.map((s) => s.title).join(" + "), reason: "It asks the same supplier for more time twice." });
      return;
    }
    // The signature must distinguish actions, not just forecast adjustments: ASK_SUPPLIER and MOVE_PAYMENT can
    // carry the identical MOVE_DUE adjustment, and deduping them to one would drop a real choice. The explicit
    // same-due and same-supplier rejections above still run first.
    const actionSignature = subset
      .flatMap((s) => s.actions)
      .map((a) => `${a.kind}:${a.targetId ?? ""}:${a.payeeId ?? ""}:${a.orderId ?? ""}:${a.dueId ?? ""}`)
      .sort()
      .join(",");
    const sig = `${actionSignature}|${adjustmentSignature(adjustments)}`;
    if (seen.has(sig)) return;
    seen.add(sig);

    let metrics;
    try {
      metrics = runMetrics(input, adjustments, base);
    } catch (error) {
      rejected.push({ id: subset.map((s) => s.id).join("+"), title: subset.map((s) => s.title).join(" + "), reason: error instanceof Error ? error.message : "Couldn't evaluate this combination." });
      return;
    }
    const { after, unsafeDay } = metrics;
    if (unsafeDay) {
      rejected.push({ id: subset.map((s) => s.id).join("+"), title: subset.map((s) => s.title).join(" + "), reason: `It would leave ${formatDay(unsafeDay.date)} at ${formatRupees(unsafeDay.closingCents)}, below your ${formatRupees(input.minimumBalanceCents)} minimum and worse than before.` });
      return;
    }
    const shortDaysAfter = countShortDays(after.days);
    const minAfter = minClosing(after.days);
    const cost = subset.reduce((s, x) => s + x.costCents, 0);
    const safe = shortDaysAfter === 0;
    // Score: safe bonus, fewer short days, higher minimum, lower cost, fewer actions. A loan is the last resort: a plan
    // with one ranks below every safe plan without one, and is picked only when nothing else covers the gap.
    const usesLoan = subset.some((st) => st.actions.some((a) => a.kind === "GAP_LOAN"));
    const score =
      (safe ? 100000 : 0) -
      (usesLoan ? 50000 : 0) +
      (baseShortDays - shortDaysAfter) * 1000 +
      Math.round((minAfter - baseMin) / 100) -
      Math.round(cost / 100) -
      subset.length * 5;

    const reasons: string[] = [];
    reasons.push(safe ? "No short day remains in the 30-day forecast." : `${shortDaysAfter} short day${shortDaysAfter === 1 ? "" : "s"} remain.`);
    if (minAfter > baseMin) reasons.push(`The lowest day rises from ${formatRupees(baseMin)} to ${formatRupees(minAfter)}.`);
    if (cost > 0) reasons.push(`It costs ${formatRupees(cost)}.`);
    if (subset.length > 1) reasons.push(`It takes ${subset.length} steps together.`);

    options.push({
      id: subset.map((s) => s.id).join("+"),
      rank: 0,
      title: subset.length === 1 ? subset[0]!.title : subset.map((s) => s.title).join(" + "),
      detail: subset.map((s) => s.detail).join(" "),
      actions: subset.flatMap((s) => s.actions),
      shortDaysBefore: baseShortDays,
      shortDaysAfter,
      minimumClosingBeforeCents: baseMin,
      minimumClosingAfterCents: minAfter,
      firstShortfallBefore: base.firstShortfall,
      firstShortfallAfter: after.firstShortfall,
      totalCostCents: cost,
      simulated: subset.some((s) => s.simulated),
      score,
      reasons,
      safe,
    });
  }

  // combinations
  const all = atomics;
  const n = all.length;
  const max = Math.min(maxCombine, n);
  for (let size = 1; size <= max; size++) {
    // simple recursive combinations
    const combine = (start: number, chosen: AtomicStrategy[]) => {
      if (chosen.length === size) {
        evaluateSubset([...chosen]);
        return;
      }
      for (let i = start; i < n; i++) {
        chosen.push(all[i]!);
        combine(i + 1, chosen);
        chosen.pop();
      }
    };
    combine(0, []);
  }

  // Rank: safe first, then score desc, then fewer actions, then id.
  options.sort((a, b) => {
    if (a.safe !== b.safe) return a.safe ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    if (a.actions.length !== b.actions.length) return a.actions.length - b.actions.length;
    return a.id.localeCompare(b.id);
  });
  options.forEach((o, i) => (o.rank = i + 1));

  const noSafeSolution = options.length > 0 ? !options.some((o) => o.safe) : baseShortDays > 0;

  return {
    storeId: input.storeId,
    today: input.today,
    baseFirstShortfall: base.firstShortfall,
    shortDaysBefore: baseShortDays,
    minimumClosingBeforeCents: baseMin,
    options,
    rejected,
    noSafeSolution,
  };
}

export interface PlanRecoveryOptions {
  /** Real sent-reminder counts per order for the last 48 hours, when the caller already counted them. */
  remindersSentLast48hByOrderId?: Readonly<Record<string, number>>;
}

/**
 * The options a page should render: the top `limit` by rank, plus the best-ranked singleton ASK_SUPPLIER option
 * pinned in when it falls outside that slice (so the ask the owner can act on stays visible). Deduped by option
 * id; the plan itself is unchanged.
 */
export function visiblePlanOptions(options: readonly RecoveryPlanOption[], limit = 15): RecoveryPlanOption[] {
  const top = options.slice(0, limit);
  const pinned = options.find((o) => o.actions.length === 1 && o.actions[0]?.kind === "ASK_SUPPLIER");
  return pinned && !top.some((o) => o.id === pinned.id) ? [...top, pinned] : [...top];
}

/** Rejected entries in display order: supplier-ask exclusions first (refused/expired/waiting asks stay visible), then the rest. */
export function visiblePlanRejections(rejected: readonly RecoveryPlanRejection[], limit = 20): RecoveryPlanRejection[] {
  const asks = rejected.filter((r) => r.id.startsWith("ask_"));
  const rest = rejected.filter((r) => !r.id.startsWith("ask_"));
  return [...asks, ...rest].slice(0, limit);
}

// Alias helpers for async callers
export async function planRecovery(storeId: StoreId, options: PlanRecoveryOptions = {}): Promise<RecoveryPlan> {
  // Lazy import to avoid circulars
  const { inputFromRows } = await import("@/lib/forecast");
  const { loadStoreRows } = await import("@/lib/forecast/load");
  const { todayForStore, realNow } = await import("@/lib/shared/clock");
  const day = await todayForStore(storeId);
  const rows = await loadStoreRows(storeId, day);
  const input = inputFromRows(rows, storeId, day);
  // unpaid orders
  let unpaidOrders: RecoveryPlannerInput["unpaidOrders"] = [];
  try {
    const db = (await import("@/lib/shared/db")).getDb();
    // Count sent reminders in the last 48 hours the same way findRecoveryCandidates does (lib/recovery/index.ts):
    // the _count of outbox messages for the order since then. The order/status filter stays exactly as it was, so
    // the same orders are considered; only the count stops being a hardcoded 0 (Guard rule 3 uses the real one).
    const since = new Date(realNow().getTime() - 48 * 60 * 60 * 1000);
    const orders = await db.order.findMany({ where: { storeId, status: { in: ["ABANDONED", "FAILED", "PARTIALLY_PAID"] } }, include: { customer: { select: { name: true, contactConsent: true } }, _count: { select: { outbox: { where: { sentAt: { gte: since } } } } } } });
    unpaidOrders = orders.map((o) => ({ orderId: o.id, customerName: o.customer.name, amountCents: Math.max(0, o.totalCents - (o.netCents ?? 0)), dueOn: o.dueOn ?? day, contactConsent: o.customer.contactConsent, remindersSentLast48h: options.remindersSentLast48hByOrderId?.[o.id] ?? o._count?.outbox ?? 0 }));
  } catch {
    unpaidOrders = [];
  }
  // Supplier asks already sent for this store: WAITING (don't re-ask while pending) and REFUSED/EXPIRED rows
  // exclude their (payee, due) from new options. Best-effort like the orders load above: no database, no exclusions.
  let excludedAsks: ExcludedSupplierAsk[] = [];
  try {
    const db = (await import("@/lib/shared/db")).getDb();
    const rows = await db.recoveryAction.findMany({
      where: { storeId, kind: "ASK_SUPPLIER", status: { in: [...EXCLUDED_ASK_STATUSES] } },
      select: { payeeId: true, dueId: true, status: true },
    });
    excludedAsks = rows.map((r) => ({ payeeId: r.payeeId, dueId: r.dueId, status: r.status }));
  } catch {
    excludedAsks = [];
  }
  return planRecoveryFromInput({ input, unpaidOrders, excludedAsks });
}

export const buildRecoveryPlan = planRecovery;
export const buildRecoveryPlanFromInput = planRecoveryFromInput;
export const recoveryPlanFrom = planRecoveryFromInput;
export const recoveryPlanFromInput = planRecoveryFromInput;