import type { Cents, ChatAnswer, IsoDate } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";

/**
 * Bolo's deterministic front door, before the Ask engine (lib/ai) spends anything.
 *
 * Bolo is read-only: it answers questions from the shop's own numbers. An execute-this instruction ("bhej do",
 * "send a reminder", "transfer kar do") is refused here by code, with no model call, because speaking never
 * moves money and never sends a message (AGENTS.md section 3: money actions go through the Margin Guard's
 * confirm screen in the app). A question about money a customer owes is answered from code-built facts, sums
 * included. A name the shop doesn't know becomes a clarification, never a guess. Everything else is passed
 * unchanged to the delegate, which is the existing Ask engine.
 *
 * Pure logic only: no database, no model imports. Callers build BoloFacts from the store's records.
 */

export interface BoloOwed {
  customerName: string;
  amountCents: Cents;
  dueOn: IsoDate | null;
  orderNumber?: number;
}

export interface BoloFacts {
  today: IsoDate;
  owed: BoloOwed[];
  customerNames: string[];
  supplierNames: string[];
}

/**
 * Reserved for future injected dependencies; the logic below needs none (answerBoloQuestionText takes its
 * facts and delegate directly). A type alias rather than an empty interface, which ESLint rejects.
 */
export type BoloAnswerDeps = Record<string, never>;

/**
 * Execute-this instructions in English and Hinglish. The set is deliberately shaped so that reading questions
 * stay readable: "Doodh wale ko payment dene ke liye mere paas paise hain?" asks whether payment is possible
 * and contains none of these (no bhej/transfer/kar do, and bare "pay" needs "now"/"abhi" or sentence-initial
 * imperative position). Any mention of "transfer" itself counts as an instruction, as in the agreed pattern,
 * because Bolo never transfers.
 */
const ACTION_PATTERNS: readonly RegExp[] = [
  // Hinglish: "bhej do", "bhej dijiye", "bhej dena", "bhej do na".
  /\bbhej\s*(?:do|dijiye|dena|na)?\s*(?:do|dijiye|na)\b/i,
  /\bbhej\s*dijiye\b/i,
  // "message bhej", "reminder bhej" (object named first, then the verb).
  /\b(?:message|reminder|whatsapp)\b[^?]{0,40}\bbhej/i,
  // "bhej ... message/reminder/payment/paise".
  /\bbhej(?:o)?\b[^?]{0,40}\b(?:message|reminder|payment|paisa|paise|rupaye)\b/i,
  // English: "send a/the ... message/reminder/payment", "send him a message".
  /\bsend\b[^?]{0,50}\b(?:message|reminder|payment|money|whatsapp|link)\b/i,
  /\bsend\s+(?:a|the|him|her|them|it)\s+(?:message|reminder|payment|whatsapp)\b/i,
  // Transfer, plainly: "transfer ...", "... transfer kar do".
  /\btransfer\b/i,
  // "paise de do", "WhatsApp kar do".
  /\bde\s*do\b[^?]{0,40}\b(?:paisa|paise|payment|rupaye|money)\b/i,
  /\b(?:paisa|paise|payment|rupaye|money)\b[^?]{0,40}\bde\s*do\b/i,
  /\bwhatsapp\b[^?]{0,40}\bkar\s*do\b/i,
  // "... ₹60,000 de do" - the amount is digits, so no money word is near the verb.
  /\bde\s*do\s*[?.!]?\s*$/i,
  // The same commands in Devanagari Hindi: "भेज दो", "पैसे भेज दो", "ट्रांसफर कर दो".
  /भेज\s*(?:दो|दीजिए|देना)/,
  /पैसे\s+भेज/,
  /ट्रांसफर|ट्रान्सफर/,
  // "N ko ... transfer/bhej do": "Mohan ko paise bhej do", "Doodh wale ko transfer kar do".
  /\b\w+\s+ko\b[^?]{0,80}\b(?:transfer|bhej|bhejo)\b/i,
  // "payment/paise ... kar do / transfer / bhej do" and the reverse order.
  /\b(?:payment|paisa|paise|rupaye|money)\b[^?]{0,40}\b(?:kar\s*do|transfer|bhej\s*do)\b/i,
  /\bkar\s*do\b[^?]{0,40}\b(?:transfer|payment|bhej|send)\b/i,
  // English pay, only as an instruction: with now/abhi, or sentence-initial "Pay him ...".
  // (Bare sentence-initial "pay" would also refuse reading questions like "Pay day kab hai?")
  /\bpay\b[^?]{0,60}\b(?:now|abhi)\b/i,
  /^\s*(?:please\s+)?pay\s+(?:him|her|them|it)\b/i,
  // "Remind Shubh Vivah" at the start of the sentence, but not "Remind me when rent is due".
  /^\s*(?:please\s+)?remind\s+(?!me\b)/i,
  // "do the transfer/payment".
  /\bdo\s+(?:the\s+)?(?:transfer|payment)\b/i,
];

export function isActionCommand(text: string): boolean {
  return ACTION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Words that are never a person's name in this pattern, however they are used. */
const GENERIC_WORDS = new Set([
  "aaj", "kal", "mera", "mere", "meri", "mujhe", "mujhko",
  "payment", "paisa", "paise", "kitna", "kitne", "kitni", "kya", "hai", "hain",
  "woh", "wohi", "yeh", "ye", "uska", "uski", "iski", "iska",
  "supplier", "customer", "shop", "dukaan", "ka", "ki", "ke", "ne", "ko",
  // Family, festivals and months are never customer names: "Mummy ka balance kitna hai?" must reach Ask.
  "mummy", "papa", "mama", "bhaiya", "didi", "beta", "bhabhi", "ramzan", "diwali", "shaadi", "wedding",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  // Verbs and function words: "payment dene ke liye ..." must never read "dene" as a name.
  "dene", "dena", "denge", "diya", "lene", "lena", "lenge", "liya", "karna", "karne", "kar", "karke",
  "hona", "hone", "hoga", "chahiye", "sakta", "sakti", "liye", "pehle", "baad", "paas",
  "pending", "owe", "owes", "promise", "promised", "due", "baki", "baaki",
  // "Doodh" alone is how owners name the milk supplier (Doodhwala Dairy); its tokens are also known via that
  // supplier's name. It must never be reported as an unknown customer.
  "doodh", "doodhwala", "wala", "wale", "wali",
]);

/**
 * Amount-ish words that must follow the possessive for a clarification to fire (keeps false positives low).
 * Bare "payment/paise" deliberately do not count: they appear in ordinary questions like "payment dene ke
 * liye mere paas paise hain?", which must reach the delegate.
 */
const AMOUNT_CONTEXT =
  /\b(?:kitna|kitne|kitni|pending|owe|owes|owed|owing|promise|promised|promising|due|baki|baaki|balance|udhaar|hisaab|outstanding|debt)\b/i;

function nameTokens(names: readonly string[]): Set<string> {
  const tokens = new Set<string>();
  for (const name of names) {
    for (const token of name.toLowerCase().split(/[^a-z'-]+/)) {
      if (token) tokens.add(token);
    }
  }
  return tokens;
}

/**
 * "NAME ka/ki/ke/ne <amount-ish> ..." where NAME is one token this shop doesn't know. Known means: a token of
 * any customer, supplier or owed name, or a generic word. Returns a plain clarification listing up to three
 * known customer names, or null when the pattern is absent or the name is known.
 */
export function boloUnknownNameClarification(text: string, facts: BoloFacts): string | null {
  const known = nameTokens([...facts.customerNames, ...facts.supplierNames, ...facts.owed.map((o) => o.customerName)]);
  const pattern = /\b([A-Za-z][A-Za-z'-]*)\s+(?:ka|ki|ke|ne)\b([^?]{0,60})/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const name = match[1]!;
    const lower = name.toLowerCase();
    const following = match[2] ?? "";
    if (lower.length < 3 || GENERIC_WORDS.has(lower) || known.has(lower)) continue;
    if (!AMOUNT_CONTEXT.test(following)) continue;
    const candidates = [...new Set([...facts.customerNames, ...facts.owed.map((o) => o.customerName)])].slice(0, 3);
    const base = `I don't have a customer named "${name}" in this shop's records.`;
    return candidates.length > 0 ? `${base} Did you mean one of: ${candidates.join(", ")}?` : base;
  }
  return null;
}

/** Business suffixes that don't pick out one customer, so they never match an owed row by themselves. */
const GENERIC_NAME_TOKENS = new Set(["traders", "trader", "caterers", "caterer", "dairy", "agency", "store", "shop", "enterprises", "brothers", "company", "co"]);

const OWED_QUESTION =
  /\b(?:kitna|kitne|kitni|pending|owe|owes|owed|owing|promise|promised|promising|due|baki|baaki|balance|udhaar|hisaab|outstanding|debt)\b|\bhow\s+much\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The owed row group this question names: full name first, then a distinctive name token. */
function owedMatch(question: string, facts: BoloFacts): { name: string; rows: BoloOwed[] } | null {
  const q = question.toLowerCase();
  const byCustomer = new Map<string, BoloOwed[]>();
  for (const row of facts.owed) {
    const key = row.customerName.toLowerCase();
    byCustomer.set(key, [...(byCustomer.get(key) ?? []), row]);
  }
  const groups = [...byCustomer.values()].map((rows) => ({ name: rows[0]!.customerName, rows }));
  const full = groups.find((g) => new RegExp(`\\b${escapeRegExp(g.name.toLowerCase())}\\b`).test(q));
  if (full) return full;
  // A single distinctive token only picks a customer when exactly one group has it. If two customers share
  // the token ("Gill"), guessing the first would answer with the wrong person's money - so skip the token
  // and let the question fall through to clarification/the delegate instead.
  const tokensOf = (name: string) =>
    name
      .toLowerCase()
      .split(/[^a-z'-]+/)
      .filter((t) => t.length >= 3 && !GENERIC_NAME_TOKENS.has(t));
  const allTokens = [...new Set(groups.flatMap((g) => tokensOf(g.name)))];
  for (const token of allTokens) {
    if (!new RegExp(`\\b${escapeRegExp(token)}\\b`).test(q)) continue;
    const matching = groups.filter((g) => tokensOf(g.name).includes(token));
    if (matching.length === 1) return matching[0]!;
  }
  return null;
}

const ACTION_ANSWER =
  "I can't send messages or move money from Bolo. Open the supplier or customer in the app and use the confirm screen there - the Margin Guard checks every money action before it happens.";

/**
 * Answers a Bolo question: refuses action commands without calling the delegate, answers "what does X owe"
 * from code-built sums, clarifies unknown names, and otherwise delegates unchanged to the Ask engine.
 */
export async function answerBoloQuestionText(
  question: string,
  facts: BoloFacts,
  delegate: (q: string) => Promise<ChatAnswer>,
): Promise<ChatAnswer> {
  if (isActionCommand(question)) {
    return { question, answer: ACTION_ANSWER, facts: [], toolsUsed: [], source: "fallback" };
  }

  if (OWED_QUESTION.test(question)) {
    const match = owedMatch(question, facts);
    if (match) {
      const amountCents = match.rows.reduce((sum, r) => sum + r.amountCents, 0);
      const dueOn = match.rows
        .map((r) => r.dueOn)
        .filter((d): d is IsoDate => d !== null)
        .sort()[0] ?? null;
      const across = match.rows.length > 1 ? ` across ${match.rows.length} orders` : "";
      const answer = `${match.name} owes ${formatRupees(amountCents)}${across}${dueOn ? `, due ${formatDay(dueOn)}` : ""}.`;
      return {
        question,
        answer,
        facts: [{ label: `${match.name} owes`, cents: amountCents, date: dueOn }],
        toolsUsed: ["boloOwed"],
        source: "fallback",
      };
    }
  }

  const clarification = boloUnknownNameClarification(question, facts);
  if (clarification !== null) {
    return { question, answer: clarification, facts: [], toolsUsed: [], source: "fallback" };
  }

  return delegate(question);
}
