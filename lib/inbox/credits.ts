import type { Cents, IsoDate } from "@/types";
import { amountsIn } from "./numbers";
import { CREDIT_LINE } from "./rules";

/**
 * A supplier's promise to take money off their next bill, and the check when that bill arrives. The month keeps
 * planning the full bill until the bill itself shows the credit: a promise to take money off isn't money.
 */

/** A credit the owner kept, still waiting for a bill that shows it. */
export interface OpenCredit {
  id: string;
  payeeId: string;
  payeeName: string;
  amountCents: Cents;
  reason: string;
  promisedOn: IsoDate;
}

export type CreditVerdict =
  /** A line on the bill takes the promised amount off: kept. */
  | { kind: "shown"; line: string }
  /** The total is lower than planned, but no line says why: fewer goods would do that too, so ask. */
  | { kind: "lower"; byCents: Cents }
  /** Nothing on the bill shows it. */
  | { kind: "missing" };

/**
 * What a bill shows about a credit. Pure: code reads the bill's own lines. A lower total alone proves nothing (the
 * dairy may simply have sent less milk), so it's "lower", never "shown".
 */
export function creditOnBill(billText: string, creditCents: Cents, billCents: Cents | null, plannedCents: Cents | null): CreditVerdict {
  for (const line of billText.split("\n")) {
    if (CREDIT_LINE.test(line) && amountsIn(line, { loose: true }).some((a) => a.cents === creditCents)) return { kind: "shown", line: line.trim() };
  }
  if (billCents !== null && plannedCents !== null && billCents < plannedCents) return { kind: "lower", byCents: plannedCents - billCents };
  return { kind: "missing" };
}
