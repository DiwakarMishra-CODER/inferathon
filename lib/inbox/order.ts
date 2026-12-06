import type { Cents, InboxOrderLine } from "@/types";
import { formatRupees } from "@/lib/shared/money";
import { normalizeDigits } from "./numbers";
import { ITEM_WORDS } from "./rules";

/**
 * A customer's order, read by code: which products, how many, priced from the shop's own price list. A model never
 * prices anything. Anything code can't be sure of (an item not on the list, no quantity, 2.3 kg of a 500 g box)
 * becomes a question, and the order stays a note until the owner answers.
 */

/** A product as the order reader needs it. */
export interface PriceListItem {
  id: string;
  sku: string;
  name: string;
  priceCents: Cents;
}

/** One unit of a product, from its name: "Kaju katli, 500 g" is 500 grams; "Malai ghewar, 4 pieces" is 4 pieces. */
export type ProductUnit = { kind: "grams"; size: number } | { kind: "pieces"; size: number } | { kind: "each" };

export function unitOf(name: string): ProductUnit {
  const tail = name.includes(",") ? name.slice(name.lastIndexOf(",") + 1).trim().toLowerCase() : "";
  const weight = /^(?:per\s+)?(\d+(?:\.\d+)?)?\s*(kg|g)$/.exec(tail);
  if (weight) {
    const n = weight[1] ? Number(weight[1]) : 1;
    return { kind: "grams", size: weight[2] === "kg" ? n * 1000 : n };
  }
  const pieces = /^(\d+)\s*(?:pieces?|pcs?)$/.exec(tail);
  if (pieces) return { kind: "pieces", size: Number(pieces[1]) };
  return { kind: "each" };
}

/** "Kaju katli" from "Kaju katli, 500 g". */
export function baseName(name: string): string {
  return (name.includes(",") ? name.slice(0, name.lastIndexOf(",")) : name).trim();
}

const NUMBER_WORDS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, baarah: 12, pandrah: 15, bees: 20, pachees: 25, tees: 30, chalis: 40, chaalis: 40, pachaas: 50,
  pachas: 50, sau: 100, aadha: 0.5, adha: 0.5, aadhi: 0.5, dedh: 1.5, dhai: 2.5, dhaai: 2.5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, half: 0.5,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "छह": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "बीस": 20, "चालीस": 40,
  "पचास": 50, "आधा": 0.5, "डेढ़": 1.5, "ढाई": 2.5,
};

type MessageUnit = "kg" | "g" | "pieces" | "packs";
const UNIT_WORDS: Record<MessageUnit, readonly string[]> = {
  kg: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "किलो", "केजी"],
  g: ["g", "gm", "gms", "gram", "grams", "ग्राम"],
  pieces: ["pc", "pcs", "piece", "pieces", "nag", "पीस"],
  packs: ["box", "boxes", "dabba", "dabbe", "dibba", "dibbe", "tin", "tins", "packet", "packets", "pkt", "pack", "packs", "डब्बा", "डब्बे", "डिब्बा", "डिब्बे", "पैकेट"],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const longestFirst = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).map(escape).join("|");
/** Not inside a word, in any script (Devanagari vowel signs are marks, not letters). */
const NOT_BEFORE = "(?<![\\p{L}\\p{M}\\p{N}])";
const NOT_AFTER = "(?![\\p{L}\\p{M}\\p{N}])";
const NUM = `\\d+(?:\\.\\d+)?|${longestFirst(Object.keys(NUMBER_WORDS))}`;
const UNIT = longestFirst(Object.values(UNIT_WORDS).flat());
const LINK = "(?:ka|ki|ke|of|x|×)";

/** A number, then a unit ("2 kg", "2kg", "do kilo", "3 dabbe") or nothing more ("8"). */
const QTY = `${NOT_BEFORE}(${NUM})(?:\\s*(${UNIT})${NOT_AFTER}|${NOT_AFTER})`;
/** A quantity just before an item's name: "2 kg kaju katli", "2 kg ki kaju katli". */
const QTY_BEFORE = new RegExp(`${QTY}\\s*(?:${LINK}\\s+)?$`, "u");
/** Just after it: "kaju katli 2 kg", "kaju katli ke 2 dabbe". */
const QTY_AFTER = new RegExp(`^\\s*(?:[:\\-–]|${LINK})?\\s*${QTY}`, "u");
/** Every quantity with a unit, to catch items that aren't on the price list ("3 kg barfi"). */
const QTY_WITH_UNIT = new RegExp(`${NOT_BEFORE}(${NUM})\\s*(${UNIT})${NOT_AFTER}`, "gu");
/** "₹500 ka kaju katli" is money, not 500 boxes. */
const MONEY_BEFORE = /(?:₹|\brs\.?|\binr)\s*$/;

function unitWord(word: string | undefined): MessageUnit | null {
  if (!word) return null;
  for (const [unit, words] of Object.entries(UNIT_WORDS) as [MessageUnit, readonly string[]][]) if (words.includes(word)) return unit;
  return null;
}

function numberValue(word: string): number {
  return /^\d/.test(word) ? Number(word) : (NUMBER_WORDS[word] ?? Number.NaN);
}

interface Quantity {
  value: number;
  unit: MessageUnit | null;
  start: number;
  end: number;
}

/**
 * A quantity from a regex match on a slice of `t` starting at `offset`. A number word needs a unit ("bhej do kaju
 * katli" isn't 2), and a number after ₹ or Rs is money.
 */
function quantityFrom(m: RegExpExecArray | null, offset: number, t: string): Quantity | null {
  if (!m) return null;
  const word = m[1]!;
  const unit = unitWord(m[2]);
  if (!/^\d/.test(word) && !unit) return null;
  const value = numberValue(word);
  if (!(value > 0)) return null;
  const start = offset + m.index + m[0].indexOf(word);
  if (MONEY_BEFORE.test(t.slice(Math.max(0, start - 6), start))) return null;
  const end = unit ? offset + m.index + m[0].lastIndexOf(m[2]!) + m[2]!.length : start + word.length;
  return { value, unit, start, end };
}

export interface OrderReading {
  lines: InboxOrderLine[];
  /** Questions for the owner; while there are any, the order stays a note. */
  problems: string[];
}

/** Reads an order message against the price list. Pure: no SIE, no database. */
export function readOrder(text: string, priceList: readonly PriceListItem[]): OrderReading {
  const t = normalizeDigits(text).toLowerCase().replace(/\s+/g, " ");
  const problems: string[] = [];

  // 1. Every product name in the message, longest names first, never two on the same words.
  const names = priceList
    .flatMap((p) => [...new Set([baseName(p.name).toLowerCase(), ...(ITEM_WORDS[p.sku] ?? [])])].map((word) => ({ word, product: p })))
    .sort((a, b) => b.word.length - a.word.length);
  const found: { start: number; end: number; product: PriceListItem; word: string }[] = [];
  for (const { word, product } of names) {
    const re = new RegExp(`${NOT_BEFORE}${escape(word)}${NOT_AFTER}`, "gu");
    for (let m = re.exec(t); m; m = re.exec(t)) {
      const start = m.index;
      const end = start + m[0].length;
      if (!found.some((f) => start < f.end && end > f.start)) found.push({ start, end, product, word });
    }
  }
  found.sort((a, b) => a.start - b.start);

  // 2. The quantity for each: just before its name, else just after; a quantity is used once.
  const used: { start: number; end: number }[] = [];
  const free = (q: Quantity | null) => q !== null && !used.some((u) => q.start < u.end && q.end > u.start);
  const byProduct = new Map<string, InboxOrderLine>();
  for (let i = 0; i < found.length; i++) {
    const f = found[i]!;
    const from = i > 0 ? found[i - 1]!.end : 0;
    const to = i + 1 < found.length ? found[i + 1]!.start : t.length;
    const before = quantityFrom(QTY_BEFORE.exec(t.slice(from, f.start)), from, t);
    const after = quantityFrom(QTY_AFTER.exec(t.slice(f.end, to)), f.end, t);
    const q = free(before) ? before : free(after) ? after : null;
    if (!q) {
      // "Kaju katli" said twice, once with a quantity: the second mention adds nothing.
      if (!byProduct.has(f.product.id) && !found.slice(i + 1).some((g) => g.product.id === f.product.id)) problems.push(`How much ${f.word}?`);
      continue;
    }
    used.push(q);
    const words = t.slice(Math.min(q.start, f.start), Math.max(q.end, f.end)).trim();
    const count = unitsOf(q, f.product, words);
    if (typeof count === "string") {
      problems.push(count);
      continue;
    }
    const line = byProduct.get(f.product.id);
    const quantity = (line?.quantity ?? 0) + count;
    byProduct.set(f.product.id, {
      productId: f.product.id,
      productName: f.product.name,
      quantity,
      unitPriceCents: f.product.priceCents,
      lineCents: quantity * f.product.priceCents,
      words: line ? `${line.words} + ${words}` : words,
    });
  }

  // 3. A quantity with a unit that no product claimed: an item not on the price list.
  for (const m of t.matchAll(QTY_WITH_UNIT)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (used.some((u) => start < u.end && end > u.start) || found.some((f) => start < f.end && end > f.start)) continue;
    const next = t.slice(end).trim().split(/[\s,.;]+/).filter(Boolean).slice(0, 1).join(" ");
    problems.push(`"${`${m[0]} ${next}`.trim()}" isn't on your price list. Which item is it, and at what price?`);
  }

  if (found.length === 0 && problems.length === 0) problems.push("Which items, and how much of each? Nothing in the message matches your price list.");
  return { lines: [...byProduct.values()], problems };
}

/** How many of the product's units a quantity is, or the question to ask when that isn't a whole number. */
function unitsOf(q: Quantity, product: PriceListItem, words: string): number | string {
  const unit = unitOf(product.name);
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) > 0;
  if (q.unit === "kg" || q.unit === "g") {
    if (unit.kind !== "grams") return `How many of ${product.name} is "${words}"?`;
    const count = ((q.unit === "kg" ? q.value * 1000 : q.value)) / unit.size;
    if (whole(count)) return Math.round(count);
    const low = Math.floor(count);
    return `"${words}": ${product.name} comes in ${unit.size >= 1000 ? `${unit.size / 1000} kg` : `${unit.size} g`}. Is that ${low > 0 ? `${low} or ${low + 1}` : "1"}?`;
  }
  if (q.unit === "pieces") {
    if (unit.kind !== "pieces") return `How much is "${words}" in ${unit.kind === "grams" ? "kg" : "packs"}? ${product.name} isn't sold by the piece.`;
    const count = q.value / unit.size;
    return whole(count) ? Math.round(count) : `"${words}": ${product.name} comes in packs of ${unit.size}. How many packs?`;
  }
  if (!whole(q.value)) return `How many of ${product.name} is "${words}"?`;
  // "8 ghewar" with no unit: 8 packs of 4, or 8 pieces? Ask.
  if (q.unit === null && unit.kind === "pieces") return `Is "${words}" ${q.value} packs of ${product.name}, or ${q.value} pieces?`;
  // "500 ki kaju katli" is more likely ₹500 worth than 500 boxes.
  if (q.unit === null && q.value > MAX_PLAIN_COUNT) return `Is "${words}" ${q.value} of ${product.name}, or ${formatRupees(q.value * 100)} worth?`;
  return Math.round(q.value);
}

/** A plain number above this, with no unit, is asked about rather than read as a count. */
const MAX_PLAIN_COUNT = 50;

export function orderTotal(lines: readonly InboxOrderLine[]): Cents {
  return lines.reduce((sum, l) => sum + l.lineCents, 0);
}

/** "2 kg kaju katli: 4 × Kaju katli, 500 g at ₹650 = ₹2,600." One sentence per line. */
export function pricedLines(lines: readonly InboxOrderLine[]): string {
  return lines.map((l) => `${l.words}: ${l.quantity} × ${l.productName} at ${formatRupees(l.unitPriceCents)} = ${formatRupees(l.lineCents)}.`).join(" ");
}

/**
 * Whether every number in a line read from the English ("2 kg kaju katli") is in the message itself, as digits or a
 * number word: like amounts and days, a quantity the tidy step wrote but the customer didn't is not used.
 */
export function quantitiesInMessage(words: string, original: string): boolean {
  const t = normalizeDigits(original).toLowerCase();
  const said = (value: number) =>
    new RegExp(`${NOT_BEFORE}${escape(String(value))}(?![\\p{N}])`, "u").test(t) ||
    Object.entries(NUMBER_WORDS).some(([word, n]) => n === value && new RegExp(`${NOT_BEFORE}${escape(word)}${NOT_AFTER}`, "u").test(t));
  const numbers = [...normalizeDigits(words).toLowerCase().matchAll(new RegExp(`${NOT_BEFORE}(${NUM})(?![\\p{N}])`, "gu"))].map((m) => numberValue(m[1]!));
  return numbers.every((n) => Number.isNaN(n) || said(n));
}
