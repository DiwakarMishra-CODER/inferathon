import type { Cents, DayState, Forecast, IsoDate } from "@/types";
import { formatRupees } from "@/lib/shared/money";
import { forecastFrom, counterfactual, type ForecastInput } from "./engine";

export interface PromiseImpact {
  before: Forecast;
  after: Forecast;
  firstAffectedDate: IsoDate;
  closingBalanceBefore: Cents;
  closingBalanceAfter: Cents;
  stateBefore: DayState;
  stateAfter: DayState;
  shortByBefore: Cents;
  shortByAfter: Cents;
  affectedObligations: string[];
  affectedGoals: string[];
  differenceAttributable: Cents;
  assumptions: string[];
  reserveViolation: boolean;
  fundingShortage: boolean;
}

function promiseDate(p: unknown): IsoDate {
  const o = (p ?? {}) as Record<string, unknown>;
  return (o.date ?? o.promisedDate ?? o.dueOn ?? o.when) as IsoDate;
}

function promiseAmount(p: unknown): Cents {
  const o = (p ?? {}) as Record<string, unknown>;
  return (o.amountCents ?? o.promisedAmountCents ?? o.amount ?? o.cents) as Cents;
}

/** The order this promise belongs to, whichever shape the caller used (forecast orderId, obligationId, or the promise's own id when it has no obligation). */
function promiseOrderId(p: unknown): string | null {
  const o = (p ?? {}) as Record<string, unknown>;
  const value = o.orderId ?? o.obligationId ?? o.id;
  return typeof value === "string" && value ? value : null;
}

/** The commitment's own id (Promise.id), when the caller states it. Matching on this is strict: it is the only key that separates instalments of one order. */
function promiseIdOf(p: unknown): string | null {
  const o = (p ?? {}) as Record<string, unknown>;
  const value = o.promiseId ?? o.id;
  return typeof value === "string" && value ? value : null;
}

interface GoalLike {
  id: string;
  amountCents: number;
  savedCents: number;
  wantedOn: string | null;
}

/** Goals carried on the input or the promise argument, when a caller supplies real goal rows. Empty when none are supplied: affectedGoals is then honestly empty, never invented. */
function goalsOf(input: ForecastInput, p: unknown): GoalLike[] {
  const raw = input.goals ?? ((p ?? {}) as Record<string, unknown>).goals;
  if (!Array.isArray(raw)) return [];
  const goals: GoalLike[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === "string" && o.id ? o.id : typeof o.title === "string" ? o.title : null;
    const amountCents = o.amountCents;
    if (!id || typeof amountCents !== "number" || !Number.isSafeInteger(amountCents)) continue;
    goals.push({
      id,
      amountCents,
      savedCents: typeof o.savedCents === "number" && Number.isSafeInteger(o.savedCents) ? o.savedCents : 0,
      wantedOn: typeof o.wantedOn === "string" && o.wantedOn ? o.wantedOn : null,
    });
  }
  return goals;
}

/** The amount still to come under a promise (promised minus allocated), when the caller states it explicitly. */
function promiseRemaining(p: unknown): Cents | null {
  const o = (p ?? {}) as Record<string, unknown>;
  const value = o.remainingCents ?? o.remainingAmountCents ?? o.outstandingCents;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? (value as Cents) : null;
}

export function promiseImpact(input: ForecastInput, promise: unknown): PromiseImpact {
  const date = promiseDate(promise);
  // The amount attributable to a promise is what the forecast actually counts for it: its remaining
  // amount (promised minus already allocated), never the full commitment. When the promise is already
  // counted in the input (the normal case: an eligible OPEN/PARTIALLY_FULFILLED promise in the rows),
  // the before scenario excludes it and the after scenario is the input as-is, so the promise is counted
  // exactly once. A promise that is not in the input keeps the older meaning: before is the input as-is
  // and after adds its (remaining, when stated) amount on its day.
  const orderId = promiseOrderId(promise);
  const promiseId = promiseIdOf(promise);
  const statedAmount = promiseRemaining(promise) ?? promiseAmount(promise);
  const counted = input.promises ?? [];
  // Match on promiseId when the caller states one: an order can carry several instalments, and
  // attributing the first entry for the order to this promise would move another instalment's
  // money. The orderId/date fallbacks remain only for legacy callers and seed/test rows that
  // carry no promise id at all.
  let matchedIndex = promiseId ? counted.findIndex((p) => (p.promiseId ?? p.id) === promiseId) : -1;
  if (matchedIndex < 0 && !promiseId) {
    matchedIndex = orderId ? counted.findIndex((p) => p.orderId === orderId) : -1;
    if (matchedIndex < 0 && !orderId) {
      matchedIndex = counted.findIndex((p) => p.date === date && (p.amountCents === statedAmount || p.amountCents === promiseAmount(promise)));
    }
  }

  let before: Forecast;
  let after: Forecast;
  let amount: Cents;
  let assumptions: string[];
  if (matchedIndex >= 0) {
    const entry = counted[matchedIndex]!;
    amount = entry.amountCents;
    before = forecastFrom({ ...input, promises: counted.filter((_, i) => i !== matchedIndex) });
    after = forecastFrom(input);
    assumptions = [
      `Before excludes this promise; after counts its remaining amount of ${formatRupees(amount)} on its promised day.`,
      "No other payments, sales or adjustments change.",
      `Forecast covers ${before.days.length} days from ${input.today}.`,
    ];
  } else {
    amount = statedAmount;
    before = forecastFrom(input);
    after = forecastFrom(counterfactual(input, { date, amountCents: amount }));
    assumptions = [
      "The promise is counted as money in on its promised day.",
      "No other payments, sales or adjustments change.",
      `Forecast covers ${before.days.length} days from ${input.today}.`,
    ];
  }

  let firstAffectedDate: IsoDate = input.today;
  let found = false;
  for (let i = 0; i < before.days.length; i++) {
    if (before.days[i].closingCents !== after.days[i].closingCents) {
      firstAffectedDate = before.days[i].date;
      found = true;
      break;
    }
  }
  if (!found) {
    if (date && date >= input.today && date <= before.days[before.days.length - 1].date) {
      firstAffectedDate = date;
    } else {
      firstAffectedDate = input.today;
    }
  }

  const bDay = before.days.find((d) => d.date === firstAffectedDate) ?? before.days[0];
  const aDay = after.days.find((d) => d.date === firstAffectedDate) ?? after.days[0];

  const minimum = input.minimumBalanceCents;
  const reserveViolation = bDay.closingCents < minimum;
  const fundingShortage = bDay.closingCents < 0;

  // A goal is affected when this promise's money changes whether its wanted day is funded:
  // the closing balance on that day covers what is still to save (amount minus already saved)
  // in one future and not the other. Goals without a wanted day, already fully saved, or whose
  // wanted day is outside the forecast cannot be judged and are left out.
  const affectedGoals = goalsOf(input, promise).flatMap((goal) => {
    if (!goal.wantedOn) return [];
    const needed = goal.amountCents - goal.savedCents;
    if (needed <= 0) return [];
    const goalBefore = before.days.find((d) => d.date === goal.wantedOn);
    const goalAfter = after.days.find((d) => d.date === goal.wantedOn);
    if (!goalBefore || !goalAfter) return [];
    return goalBefore.closingCents < needed && goalAfter.closingCents >= needed ? [goal.id] : [];
  });

  return {
    before,
    after,
    firstAffectedDate,
    closingBalanceBefore: bDay.closingCents,
    closingBalanceAfter: aDay.closingCents,
    stateBefore: bDay.state,
    stateAfter: aDay.state,
    shortByBefore: bDay.shortByCents,
    shortByAfter: aDay.shortByCents,
    affectedObligations: bDay.dues.map((d) => d.id),
    affectedGoals,
    differenceAttributable: aDay.closingCents - bDay.closingCents,
    assumptions,
    reserveViolation,
    fundingShortage,
  };
}