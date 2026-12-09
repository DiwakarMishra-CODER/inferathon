import type { Cents } from "@/types";

/**
 * Amounts the way they arrive on an Indian shop's phone, read by code (AI never calculates money):
 * "₹42,000", "Rs. 1,50,000/-", "48000 ka payment", "62k", "8-9 hazaar", "2 lakh", "बासठ हज़ार रुपये", "डेढ़ लाख".
 *
 * Plain numbers count as money only when they look like it: a currency mark or word, a multiplier (k, hazaar, lakh),
 * or at least 100 and not followed by a unit ("20 kg", "15 tareek"). Number words ("बासठ", "saath") count only before
 * a multiplier or currency word, because "do" and "saath" are everyday Hinglish words too. Numbers of 10 or more
 * digits are references (UTRs, phone numbers), never money.
 *
 * Speech-to-text sometimes drops an aspiration ("बासत" for "बासठ", 62). Such a word is matched loosely only when the
 * loose spelling belongs to exactly one number, and the amount is marked `approximate`: the agent then asks.
 */

export interface FoundAmount {
  cents: Cents;
  /** The words it was read from. */
  text: string;
  /** Read through a loose spelling: the owner should confirm it. */
  approximate: boolean;
}

const HINDI_1_TO_99 = [
  "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ", "दस",
  "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह", "अठारह", "उन्नीस", "बीस",
  "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताईस", "अट्ठाईस", "उनतीस", "तीस",
  "इकतीस", "बत्तीस", "तैंतीस", "चौंतीस", "पैंतीस", "छत्तीस", "सैंतीस", "अड़तीस", "उनतालीस", "चालीस",
  "इकतालीस", "बयालीस", "तैंतालीस", "चवालीस", "पैंतालीस", "छियालीस", "सैंतालीस", "अड़तालीस", "उनचास", "पचास",
  "इक्यावन", "बावन", "तिरपन", "चौवन", "पचपन", "छप्पन", "सत्तावन", "अट्ठावन", "उनसठ", "साठ",
  "इकसठ", "बासठ", "तिरसठ", "चौंसठ", "पैंसठ", "छियासठ", "सड़सठ", "अड़सठ", "उनहत्तर", "सत्तर",
  "इकहत्तर", "बहत्तर", "तिहत्तर", "चौहत्तर", "पचहत्तर", "छिहत्तर", "सतहत्तर", "अठहत्तर", "उन्यासी", "अस्सी",
  "इक्यासी", "बयासी", "तिरासी", "चौरासी", "पचासी", "छियासी", "सत्तासी", "अट्ठासी", "नवासी", "नब्बे",
  "इक्यानवे", "बानवे", "तिरानवे", "चौरानवे", "पंचानवे", "छियानवे", "सत्तानवे", "अट्ठानवे", "निन्यानवे",
];
/** Other spellings people (and speech-to-text) use. */
const HINDI_VARIANTS: Record<string, number> = { पांच: 5, "छः": 6, छे: 6, पन्द्रह: 15, चौव्वन: 54, छियालिस: 46 };

/** Roman Hindi number words people type. Only the common ones; anything else becomes a question. */
const ROMAN: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9,
  das: 10, gyarah: 11, barah: 12, baarah: 12, pandrah: 15, bees: 20, pachees: 25, pachis: 25, tees: 30,
  chalis: 40, chaalis: 40, pachas: 50, pachaas: 50, saath: 60, sath: 60, sattar: 70, assi: 80, nabbe: 90,
};

const MULTIPLIER: Record<string, number> = {
  सौ: 100, हज़ार: 1_000, हजार: 1_000, लाख: 1_00_000, करोड़: 1_00_00_000, करोड: 1_00_00_000,
  sau: 100, k: 1_000, thousand: 1_000, hazar: 1_000, hazaar: 1_000, hajar: 1_000, hazzar: 1_000,
  lakh: 1_00_000, lakhs: 1_00_000, lac: 1_00_000, lacs: 1_00_000, crore: 1_00_00_000, crores: 1_00_00_000, karod: 1_00_00_000,
};
/** Words that change the number after them, or stand for one: "डेढ़ लाख" = 1.5 lakh, "सवा लाख" = 1.25 lakh. */
const FRACTION: Record<string, number> = { डेढ़: 1.5, डेढ: 1.5, ढाई: 2.5, dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5 };
const PLUS_QUARTER = new Set(["सवा", "sawa", "sava"]);
const LESS_QUARTER = new Set(["पौने", "paune", "pone"]);

/** A number after these is a reference, not money: "Order 1648", "no. 1184", "#1650". Not "bill": "bill 63,000 hoga" is money. */
const REFERENCE_BEFORE = /^(?:order|orders|invoice|inv|no|number|id|ref|token|table|room|flat|house|plot|sector|#)$/i;
const CURRENCY_WORD = /^(?:₹|rs\.?|inr|rupees?|rupaye|rupaiye|rupay|रुपये|रुपए|रुपया|रूपये|रूपए|\/-)$/i;
const UNIT_AFTER = /^(?:kg|kgs|kilo|kilos|g|gm|gms|gram|grams|ltr|litre|liter|l|ml|pcs|pc|piece|pieces|box|boxes|dabba|dabbe|packet|packets|tareek|tarikh|tarik|tareekh|तारीख|date|th|st|nd|rd|%|percent|din|days|day|hafte|hafta|mahine|mahina|baje|am|pm|log|people|plate|plates|kilometre|km)$/i;

/** Devanagari digits to ASCII, and a few marks spelled two ways. */
export function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/ँ/g, "ं");
}

/**
 * Joins a reference written in groups into one number, so it's never read as money: a UTR "4000 0000 1648" (4-4-4)
 * or a phone number "98765 43210" (5-5).
 */
export function joinDigitGroups(text: string): string {
  return normalizeDigits(text)
    .replace(/(?<!\d|\d[,.])(\d{4})[ -](\d{4})[ -](\d{4})(?!\d|[,.]\d)/g, "$1$2$3")
    .replace(/(?<!\d|\d[,.])(\d{5})[ -](\d{5})(?!\d|[,.]\d)/g, "$1$2");
}

function strict(word: string): string {
  return word.replace(/ँ/g, "ं").replace(/़/g, "").replace(/[‌‍]/g, "");
}

/** Loose spelling: no nukta or nasal mark, aspirated and retroflex consonants folded together. */
function loose(word: string): string {
  const fold: Record<string, string> = { ख: "क", घ: "ग", छ: "च", झ: "ज", ठ: "त", थ: "त", ट: "त", ढ: "द", ध: "द", ड: "द", ण: "न", फ: "प", भ: "ब" };
  return strict(word)
    .replace(/ं/g, "")
    .split("")
    .map((c) => fold[c] ?? c)
    .join("");
}

const EXACT = new Map<string, number>();
const LOOSE = new Map<string, number | null>();
for (const [i, word] of HINDI_1_TO_99.entries()) EXACT.set(strict(word), i + 1);
for (const [word, value] of Object.entries(HINDI_VARIANTS)) EXACT.set(strict(word), value);
for (const [word, value] of EXACT) {
  const key = loose(word);
  // Two numbers with the same loose spelling ("सात" 7, "साठ" 60): never guess between them.
  LOOSE.set(key, LOOSE.has(key) && LOOSE.get(key) !== value ? null : value);
}

function wordNumber(word: string): { value: number; approximate: boolean } | null {
  const lower = word.toLowerCase();
  if (lower in ROMAN) return { value: ROMAN[lower]!, approximate: false };
  const exact = EXACT.get(strict(word));
  if (exact !== undefined) return { value: exact, approximate: false };
  const near = LOOSE.get(loose(word));
  return near ? { value: near, approximate: true } : null;
}

const multiplierOf = (word: string | undefined) => (word ? MULTIPLIER[strict(word).toLowerCase()] : undefined);

function digitsValue(token: string): number | null {
  const clean = token.replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
  if (clean.replace(".", "").length >= 10) return null; // a UTR or phone number
  return Number(clean);
}

function toCents(rupees: number): Cents | null {
  const cents = Math.round(rupees * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Splits text into words, keeping ₹, "/-", ranges ("8-9") and "62k" as tokens. */
function tokenize(text: string): string[] {
  return joinDigitGroups(text)
    .replace(/₹/g, " ₹ ")
    .replace(/\/-/g, " /- ")
    .replace(/(\d)\s*(k|K)\b/g, "$1 k")
    .replace(/(\d)\s*(?:-|–|to)\s*(\d)/g, "$1~$2")
    .split(/[\s;:!?()"“”'‘’]+/)
    .map((t) => t.replace(/^[.,]+|[.,]+$/g, ""))
    .filter(Boolean);
}

/**
 * Every amount of money in the text, in order. `loose: true` treats any number as money (for a field the model
 * already said is an amount, such as "62,000").
 */
export function amountsIn(text: string, options: { loose?: boolean } = {}): FoundAmount[] {
  const tokens = tokenize(text);
  const found: FoundAmount[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const before = tokens[i - 1];
    const token = tokens[i]!;
    const range = token.split("~");
    const digits = range.map(digitsValue);

    if (digits.every((d) => d !== null)) {
      let scale = 1;
      let used = 0;
      const next = tokens[i + 1];
      const m = multiplierOf(next);
      if (m) {
        scale = m;
        used = 1;
      }
      const after = tokens[i + 1 + used];
      const currencyBefore = before !== undefined && CURRENCY_WORD.test(before);
      const currencyAfter = after !== undefined && CURRENCY_WORD.test(after);
      const unitAfter = !m && next !== undefined && UNIT_AFTER.test(next);
      const big = (digits[0] ?? 0) * scale >= 100;
      const year = /^(?:19|20)\d\d$/.test(token) && !currencyBefore && !currencyAfter && !m;
      if (year && !options.loose) continue;
      // "Order 1648", "bill no. 1184", "#1650": a reference, not money.
      const reference = before !== undefined && REFERENCE_BEFORE.test(before.replace(/[:.]+$/, ""));
      if (reference && !currencyBefore && !currencyAfter && !m && !options.loose) continue;
      if (!(options.loose || currencyBefore || currencyAfter || m || (big && !unitAfter))) continue;
      if (unitAfter && !currencyBefore) continue;
      for (const d of digits) {
        const cents = toCents(d! * scale);
        const shown = m && next!.toLowerCase() === "k" ? `${token.replace("~", "-")}k` : [token.replace("~", "-"), m ? next : ""].filter(Boolean).join(" ");
        if (cents) found.push({ cents, text: [before && currencyBefore ? before : "", shown].filter(Boolean).join(" "), approximate: false });
      }
      i += used;
      continue;
    }

    // Number words: [सवा|पौने] (number | डेढ़/ढाई) multiplier [number multiplier ...] [currency]
    let j = i;
    let total = 0;
    let approximate = false;
    const words: string[] = [];
    let any = false;
    while (j < tokens.length) {
      let quarter = 0;
      const w = tokens[j]!;
      if (PLUS_QUARTER.has(w.toLowerCase())) quarter = 0.25;
      if (LESS_QUARTER.has(w.toLowerCase())) quarter = -0.25;
      const k = quarter ? j + 1 : j;
      const word = tokens[k];
      if (word === undefined) break;
      // "सवा लाख": a quarter word straight before a multiplier means one and a quarter of it.
      const bare = quarter !== 0 && multiplierOf(word) !== undefined;
      const fraction = FRACTION[strict(word).toLowerCase()];
      const number = bare ? { value: 1, approximate: false } : fraction !== undefined ? { value: fraction, approximate: false } : wordNumber(word);
      const mIndex = bare ? k : k + 1;
      const m = multiplierOf(tokens[mIndex]);
      if (!number || !m) break;
      total += (number.value + quarter) * m;
      approximate ||= number.approximate;
      words.push(...tokens.slice(j, mIndex + 1));
      any = true;
      j = mIndex + 1;
    }
    if (any) {
      const cents = toCents(total);
      if (cents) found.push({ cents, text: words.join(" "), approximate });
      i = j - 1;
    }
  }
  return found;
}

/** "9000 ki jagah 9,600", "9,600 instead of 9,000": the new amount comes after "ki jagah", before "instead of". */
const INSTEAD: { words: RegExp; newAfter: boolean }[] = [
  { words: /\s(?:ki|ke|की|के)\s+(?:jagah|jagha|jgh|जगह)\s/i, newAfter: true },
  { words: /\s(?:ke\s+bajaye|ke\s+bajay|के\s+बजाय)\s/i, newAfter: true },
  { words: /\sinstead\s+of\s/i, newAfter: false },
];

/** The new amount and the one it replaces, when the message says so in words. Null otherwise. */
export function replacedAmount(text: string): { from: FoundAmount; to: FoundAmount; words: string } | null {
  const padded = ` ${text} `;
  for (const { words, newAfter } of INSTEAD) {
    const m = words.exec(padded);
    if (!m) continue;
    const before = amountsIn(padded.slice(0, m.index)).at(-1);
    const after = amountsIn(padded.slice(m.index + m[0].length))[0];
    if (!before || !after || before.cents === after.cents) continue;
    return { ...(newAfter ? { from: before, to: after } : { from: after, to: before }), words: m[0].trim() };
  }
  return null;
}

/** The single amount a model's span stands for, or null. A range ("8,000 to 9,000") gives its upper end. */
export function amountOf(span: string): FoundAmount | null {
  const all = amountsIn(span, { loose: true });
  if (all.length === 0) return null;
  return all.reduce((a, b) => (b.cents > a.cents ? b : a));
}

const ADVANCE = /\b(?:advance|adv|token|booking|bayana|bayaana)\b|एडवांस|अग्रिम|बयाना/i;

/** The clause of `text` an amount sits in, or null when it isn't in exactly one. */
function clauseOfText(text: string, a: FoundAmount): string | null {
  const found = text.split(/,(?!\d)|;|\n|\.(?!\d)|\b(?:aur|and|but|par)\b|और/i).filter((c) => c.includes(a.text));
  return found.length === 1 ? found[0]! : null;
}

/** "1000 advance bhej rahi hoon": the amount's own clause calls it an advance. */
export function saysAdvance(text: string, amount: FoundAmount): boolean {
  const clause = clauseOfText(text, amount);
  return clause !== null && ADVANCE.test(clause);
}

const PER_UNIT = /\b(?:ka|ki|ke)\s+ek\b|\bek\s+ka\b|\beach\b|\bper\s+(?:piece|pc|pcs|unit|cylinder|kg|kilo|packet|box|litre|liter)\b|\b(?:har\s+ek|prati)\b|प्रति|एक\s+का|का\s+एक/i;

/** "2 naye chahiye, 1100 ka ek": the amount is the price of one, not the total. */
export function perUnitPrice(text: string, amount: FoundAmount): boolean {
  const clause = clauseOfText(text, amount);
  return clause !== null && PER_UNIT.test(clause);
}

/**
 * "1.5 lakh ka order, advance 25k bhej diya": two amounts, one said to be an advance. Each must sit in its own
 * clause (split at commas between words, full stops, "aur", "and"), and exactly one clause names an advance; then that
 * amount is the advance and the other is the order. Anything less clear stays a "Which amount?" question.
 */
export function advanceSplit(text: string, amounts: FoundAmount[]): { order: FoundAmount; advance: FoundAmount } | null {
  if (amounts.length !== 2) return null;
  const clauseOf = (a: FoundAmount) => clauseOfText(text, a);
  const [first, second] = amounts as [FoundAmount, FoundAmount];
  const c1 = clauseOf(first);
  const c2 = clauseOf(second);
  if (!c1 || !c2 || c1 === c2) return null;
  const a1 = ADVANCE.test(c1);
  const a2 = ADVANCE.test(c2);
  if (a1 === a2) return null;
  return a1 ? { order: second, advance: first } : { order: first, advance: second };
}
