import type { Cents } from "@/types";
import { amountsIn, joinDigitGroups } from "./numbers";

/**
 * Reading what OCR gives back from a bill photo or a payment screenshot, by code. LightOnOCR answers in Markdown and
 * sometimes writes a bill's lines as an HTML table (the SIE cookbook warns about this too), so everything becomes
 * plain lines first. Then: the bill's total (its "total" or "amount due" line, never an item line), whether the
 * bill adds up, the line that says when to pay, and the UPI IDs on a screenshot.
 */

const ENTITIES: Record<string, string> = { "&amp;": "&", "&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&#8377;": "₹", "&quot;": '"' };

/** Markdown or HTML from OCR as plain lines: table cells joined with " | ", marks and tags gone. */
export function plainLines(ocr: string): string {
  return ocr
    // One table row, one line: OCR puts each cell on a line of its own.
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_row, cells: string) =>
      [...cells.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => c[1]!.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ") + "\n",
    )
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<\/tr>|<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&[#\w]+;/g, (e) => ENTITIES[e] ?? " ")
    .split("\n")
    .map((line) =>
      line
        // OCR writes handwritten sums as LaTeX: "$1300 \, \text{L} \times 40 = 52,000$" is "1300 L x 40 = 52,000".
        .replace(/\\text\{([^}]*)\}/g, "$1")
        .replace(/\\times/g, "x")
        .replace(/\\[,;:! ]/g, " ")
        .replace(/\$/g, "")
        .replace(/^\s*#{1,6}\s*/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/^\s*[-*]{3,}\s*$/, "")
        .replace(/^\s*>\s*/, "")
        .replace(/(\s*\|\s*)+$/, "")
        .replace(/^(\s*\|\s*)+/, "")
        .replace(/(\s*\|\s*){2,}/g, " | ")
        .replace(/[ \t]+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

const TOTAL_STRONG = /\b(?:grand total|total amount due|amount due|net payable|total payable|balance due|amount payable|net amount)\b|कुल\s*(?:राशि|देय)|देय\s*राशि/i;
const TOTAL_PLAIN = /\btotal\b|कुल/i;
const SUBTOTAL = /\bsub\s*-?\s*total\b/i;
const TAX = /\b(?:gst|cgst|sgst|igst|tax|vat|cess)\b/i;
// "take dena": how OCR often reads a handwritten "tak dena".
const DUE = /\b(?:due|pay by|payable by|last date|tak dena|take dena|tak bhej|tak de|tak dedo)\b|तक\s*(?:दे|भेज)/i;

const lastAmount = (line: string): Cents | null => amountsIn(line).at(-1)?.cents ?? null;

/** The bill's total: its "amount due" line, else its "total" line (never "sub total"). Null when it has neither. */
export function billTotal(text: string): { cents: Cents; line: string } | null {
  const lines = text.split("\n");
  for (const pattern of [TOTAL_STRONG, TOTAL_PLAIN]) {
    for (const line of [...lines].reverse()) {
      if (!pattern.test(line) || SUBTOTAL.test(line)) continue;
      const cents = lastAmount(line);
      if (cents !== null) return { cents, line };
    }
  }
  return null;
}

/**
 * Whether the bill's own lines add up to its total: sub total plus taxes, or, on a hand-written bill, the "= amount"
 * lines. Null when the bill has nothing to add up.
 */
export function billAddsUp(text: string, totalCents: Cents): { ok: boolean; words: string } | null {
  const lines = text.split("\n");
  const sub = lines.find((l) => SUBTOTAL.test(l));
  const rupees = (c: number) => `₹${(c / 100).toLocaleString("en-IN")}`;
  if (sub) {
    const subCents = lastAmount(sub);
    if (subCents === null) return null;
    const taxes = lines.filter((l) => TAX.test(l) && !TOTAL_PLAIN.test(l) && !SUBTOTAL.test(l) && !/\bgstin\b/i.test(l)).map(lastAmount).filter((c): c is number => c !== null);
    const sum = subCents + taxes.reduce((s, c) => s + c, 0);
    const parts = [subCents, ...taxes].map(rupees).join(" + ");
    return { ok: sum === totalCents, words: `${parts} = ${rupees(sum)}${sum === totalCents ? "" : `, not ${rupees(totalCents)}`}` };
  }
  const items = lines.filter((l) => l.includes("=") && !TOTAL_PLAIN.test(l)).map(lastAmount).filter((c): c is number => c !== null);
  if (items.length < 2) return null;
  const sum = items.reduce((s, c) => s + c, 0);
  return { ok: sum === totalCents, words: `${items.map(rupees).join(" + ")} = ${rupees(sum)}${sum === totalCents ? "" : `, not ${rupees(totalCents)}`}` };
}

/**
 * A bill without its item rows (kept: total and due lines), for the details model, which fails on a long table (seen
 * live on 3 Dec 2026: the ghee bill failed with its rows, worked without). Code reads the rows itself.
 */
export function withoutItemRows(text: string): string {
  return text
    .split("\n")
    .filter((l) => !l.includes(" | ") || TOTAL_STRONG.test(l) || TOTAL_PLAIN.test(l) || DUE.test(l))
    .join("\n");
}

/** The line that says when to pay ("Payment due by: 18/12/2026", "Guruvar 10/12 tak dena"), or null. */
// A weekday named next to a date on a bill is the day to pay ("Gurwar 10/12 tab dena"), however OCR spells "tak".
const WEEKDAY_WORD = /\b(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?\b|\b(?:som|mangal|budh|guru|gur|shukra|shani|ravi|it)(?:u|a)?(?:v|w)aa?r\b|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार/i;
const DATE_NUMBERS = /\b\d{1,2}\s*[/.-]\s*\d{1,2}\b/;
// "Bill: 1/12 to 10/12" is the period the bill covers, never the day to pay.
const DATE_RANGE = /\d{1,2}\s*[/.-]\s*\d{1,2}\s*(?:to|se|till|until|-|–)\s*\d{1,2}\s*[/.-]\s*\d{1,2}/i;

export function dueLine(text: string): string | null {
  const lines = text.split("\n").filter((l) => !TOTAL_STRONG.test(l) && !TOTAL_PLAIN.test(l) && !DATE_RANGE.test(l));
  return lines.find((l) => DUE.test(l)) ?? lines.find((l) => WEEKDAY_WORD.test(l) && DATE_NUMBERS.test(l)) ?? null;
}

/** UPI IDs written in the text ("chashni.sweets@sim"), lower-case, in order. */
export function upiIdsIn(text: string): string[] {
  return [...text.matchAll(/\b[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,30}\b/gi)].map((m) => m[0].toLowerCase());
}

/** The 12-digit UTR in the text, spaced or not ("4000 0000 1648"), or null. */
export function utrIn(text: string): string | null {
  return /(?<!\d)(\d{12})(?!\d)/.exec(joinDigitGroups(text))?.[1] ?? null;
}

/**
 * A UTR reference made comparable: upper-case, with spaces and hyphens gone ("4000-0000 1648" and "400000001648"
 * are one payment). Used only for looking a payment up; messages to the owner keep the reference as written.
 */
export function normalizeUtr(ref: string): string {
  return ref.replace(/[\s-]/g, "").toUpperCase();
}
