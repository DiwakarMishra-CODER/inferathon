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
  const statedAmount = promiseRemaining(promise) ?? promiseAmount(promise);
  const counted = input.promises ?? [];
  let matchedIndex = orderId ? counted.findIndex((p) => p.orderId === orderId) : -1;
  if (matchedIndex < 0 && !orderId) {
    matchedIndex = counted.findIndex((p) => p.date === date && (p.amountCents === statedAmount || p.amountCents === promiseAmount(promise)));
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
    affectedGoals: [],
    differenceAttributable: aDay.closingCents - bDay.closingCents,
    assumptions,
    reserveViolation,
    fundingShortage,
  };
}