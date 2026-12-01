import type { Cents } from "@/types";

/**
 * Money is integer cents everywhere (AGENTS.md section 9). For rupees a cent is one paisa, 1/100 of a rupee:
 * ₹72.50 is 7250. Format only for display, here, with Indian digit grouping (₹1,50,000).
 * - Sentences and tiles: whole rupees, with shortfalls rounded up so a gap is never understated.
 * - Receipts and tables: exact, with paise.
 */

const MINUS = "−"; // a real minus sign, not a hyphen
const RUPEE = "₹";

const exactFormat = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function assertCents(value: number, label = "amount"): asserts value is Cents {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a whole number of paise, got ${value}`);
  }
}

/**
 * Remove what people and bank statements write around a rupee amount: "₹", "Rs.", "Rs", "INR", the "/-"
 * ending, commas in any grouping (1,50,000 or 150,000) and spaces. "Rs. 1,50,000/-" -> "150000".
 */
export function stripCurrency(text: string): string {
  return text
    .replace(/₹|\bINR\b|\bRs\b\.?/gi, "")
    .replace(/\/-/g, "")
    .replace(/[,\s]/g, "");
}

/** Rupees (as typed by a person) to paise. "72.5" -> 7250, "₹1,50,000" -> 15000000. */
export function rupeesToCents(rupees: number | string): Cents {
  const n = typeof rupees === "string" ? Number(stripCurrency(rupees)) : rupees;
  if (!Number.isFinite(n)) throw new Error(`Not an amount: ${rupees}`);
  return Math.round(n * 100);
}

/** "₹1,234.56" or "−₹1,234.56". For receipts and tables. */
export function formatCents(cents: Cents): string {
  assertCents(cents);
  const sign = cents < 0 ? MINUS : "";
  return `${sign}${RUPEE}${exactFormat.format(Math.abs(cents) / 100)}`;
}

/** "₹1,50,000" (nearest rupee) or "−₹290". For sentences, tiles and big amounts. */
export function formatRupees(cents: Cents): string {
  assertCents(cents);
  const sign = cents < 0 ? MINUS : "";
  return `${sign}${RUPEE}${wholeFormat.format(Math.round(Math.abs(cents) / 100))}`;
}

/** A gap, rounded UP to the next whole rupee: 8920 -> "₹90". Never understates a shortfall. */
export function formatShortfall(cents: Cents): string {
  assertCents(cents);
  return `${RUPEE}${wholeFormat.format(Math.ceil(Math.abs(cents) / 100))}`;
}

/** Sum a list of paise amounts, refusing anything that is not whole paise. */
export function sumCents(values: readonly Cents[]): Cents {
  return values.reduce<number>((total, v) => {
    assertCents(v);
    return total + v;
  }, 0);
}
