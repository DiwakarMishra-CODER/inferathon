import type { Cents, DayState, Forecast, IsoDate } from "@/types";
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

export function promiseImpact(input: ForecastInput, promise: unknown): PromiseImpact {
  const date = promiseDate(promise);
  const amount = promiseAmount(promise);

  const before = forecastFrom(input);
  const after = forecastFrom(counterfactual(input, { date, amountCents: amount }));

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
    assumptions: [
      "The promise is counted as money in on its promised day.",
      "No other payments, sales or adjustments change.",
      `Forecast covers ${before.days.length} days from ${input.today}.`,
    ],
    reserveViolation,
    fundingShortage,
  };
}