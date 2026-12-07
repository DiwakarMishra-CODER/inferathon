/**
 * lib/chatimport/import: bounded batch processor for a parsed WhatsApp
 * exported chat (B10 backend).
 *
 * Flow, deliberately boring and sequential:
 *   1. sort by time, then source line;
 *   2. save every message once (store.ts dedupe by fingerprint);
 *   3. skip system lines, the owner's own messages, messages already
 *      processed, and small talk;
 *   4. for the rest, ONE AT A TIME (never a fan-out), at most
 *      MAX_PROCESS_PER_RUN per call, ask the existing inbox agent to read
 *      the message. It only ever saves a reviewable proposal - this module
 *      never keeps/applies a proposal and never touches the Guard, recovery
 *      or UPI, so no money moves and nobody is contacted from an import;
 *   5. index each successfully read message as search evidence.
 *
 * Retry after the cap: capped messages are already saved, so "already
 * stored" alone cannot tell "processed" from "saved but not yet read". The
 * durable `processedAt` column on ImportedMessage (store.ts
 * processedFingerprints/markProcessed, with an in-memory fallback set) is
 * that distinction across restarts and redeploys: a capped remainder is
 * re-run and read, everything already read is skipped, so re-running the
 * same export never saves a second proposal for a message.
 */
import { readImportedMessage } from "@/lib/inbox";
import { indexMessage } from "@/lib/sie";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import type { ChatMessage } from "./parser";
import { existingFingerprints, fingerprint, markProcessed, processedFingerprints, saveImportedMessages } from "./store";

/** Hard cap on inbox-agent reads per import run: the cost ceiling for one batch. */
export const MAX_PROCESS_PER_RUN = 60;

export interface ParticipantMapping {
  counterpartyId: string | null;
  isSelf: boolean;
}

// ---------------------------------------------------------------------------
// Relevance: what is worth one bounded inbox-agent read?
// ---------------------------------------------------------------------------

/**
 * Pure small talk / acknowledgement tokens (English, Hinglish, Hindi).
 * A message is skipped only when EVERY token in it is one of these (or
 * emoji/punctuation, which tokenisation drops) - "ok payment bhej dena"
 * is not small talk, because not every token is.
 */
const SMALLTALK_TOKENS = new Set([
  "hi", "hello", "hey", "namaste", "namaskar",
  "thanks", "thank", "thankyou", "thank-you", "shukriya", "dhanyavaad", "dhanyavad",
  "ok", "okay", "kk", "k", "yes", "sure",
  "haan", "ha", "hmm", "theek", "thik", "hai", "achha", "accha", "ji",
  "हाँ", "हां", "है", "नमस्ते", "नमस्कार", "धन्यवाद", "शुक्रिया", "ठीक", "अच्छा",
]);

/**
 * Date words (English, Hinglish, Hindi): kal/parso/aaj, weekdays in Roman
 * and Devanagari, tareekh, din, hafte, mahine, month names, "end tak" is
 * handled as a phrase below.
 */
const DATE_WORDS = new Set([
  "kal", "parso", "parson", "aaj", "today", "tomorrow", "yesterday",
  "tareekh", "tarikh", "din", "hafte", "hafta", "haftey", "haftay",
  "mahine", "mahina", "mahiny",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "somvaar", "somwar", "mangalvaar", "mangalwar", "budhvaar", "budhwar",
  "guruvaar", "guruvar", "shukravaar", "shukrawar", "shanivaar", "shaniwar",
  "ravivar", "raviwar", "itvaar", "itwar",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "weekend",
  "कल", "परसो", "आज", "तारीख", "दिन", "हफ्ते", "हफ़्ते", "सप्ताह", "महीने", "महीना",
  "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार", "इतवार",
]);

/**
 * Payment / order words (English, Hinglish, Hindi): money, udhaar,
 * promises to send/pay, adjustments, damaged goods, bills and orders.
 */
const PAYMENT_ORDER_WORDS = new Set([
  "payment", "payments", "paisa", "paise",
  "rupee", "rupees", "rupay", "rupaye", "rupya", "lakh", "lakhs", "hazar", "crore",
  "udhaar", "udhar", "bhej", "bhejna", "bhejo", "bhj",
  "dunga", "dungi", "dega", "degi", "dena", "denge", "diya", "liya",
  "clear", "cleared", "adjust", "adjustment", "adjustments",
  "kharab", "bill", "billing", "order", "orders",
  "advance", "baki", "baaki", "balance", "hisab", "khata",
  "kata", "discount", "tds", "booking", "book",
  "ready", "chahiye", "mangaya", "delivery", "deliver",
  "amount", "total", "rate", "cash", "upi", "utr", "reference", "ref",
  "credited", "debited", "paid", "pay", "payable", "due", "dues",
  "पैसा", "पैसे", "रुपया", "रुपये", "उधार", "भेज", "भेजना", "भेजो",
  "दूँगा", "दूँगी", "दूंगा", "दूंगी", "देना", "देंगे", "बिल",
  "चाहिए", "बाकी", "हिसाब", "खाता", "एडवांस", "खराब",
]);

/** Multi-word business signals checked as substrings of the normalised body. */
const BUSINESS_PHRASES = ["de dena", "ready kar", "end tak", "bhej dena", "bhej do", "kar dena"];

const MONEY_PATTERNS: RegExp[] = [
  /₹\s*\d/,
  /(?:^|\s)(?:rs\.?|inr)\s*\d/i,
  /\d[\d,]*\s*(?:rs\.?|rupees?|rupay|rupaye)\b/i,
  /\b\d{12}\b/, // UTR-like reference
  /\b\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?\b/, // a written-out date
];

function tokensOf(body: string): string[] {
  return body
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, ""))
    .filter((token) => token !== "");
}

/**
 * Is this message worth one bounded inbox-agent read?
 * System lines and media/deleted placeholders are never relevant, and
 * neither is pure small talk (greeting/thanks/ack/emoji only). Everything
 * carrying a money, date or order signal (see the word lists above) is
 * relevant - and when unsure, still relevant: one capped agent read is
 * cheaper than losing a promise, and the per-run cap bounds the cost.
 */
export function isBusinessRelevant(msg: ChatMessage): boolean {
  if (msg.system || msg.mediaOmitted) return false;
  const tokens = tokensOf(msg.body);
  if (tokens.length === 0) return false;
  if (tokens.every((token) => SMALLTALK_TOKENS.has(token))) return false;

  const body = msg.body.toLowerCase();
  if (MONEY_PATTERNS.some((pattern) => pattern.test(body))) return true;
  if (tokens.some((token) => DATE_WORDS.has(token) || PAYMENT_ORDER_WORDS.has(token))) return true;
  if (BUSINESS_PHRASES.some((phrase) => body.includes(phrase))) return true;
  return true; // unsure -> relevant (see doc comment)
}

// ---------------------------------------------------------------------------
// Default dependencies (the real inbox agent and SIE evidence indexer)
// ---------------------------------------------------------------------------

/**
 * Default reader: `readImportedMessage` from "@/lib/inbox" - like
 * readForwardedMessage but without the per-visitor rate limit, taking the
 * message's own day in `at` so relative days resolve against when it was
 * sent. It only saves a reviewable proposal; nothing is kept or applied here.
 */
async function defaultRead(storeId: string, input: { sender: string; text: string; at: string }): Promise<{ changeId?: string | null } & Record<string, unknown>> {
  const result = await readImportedMessage(storeId, { sender: input.sender, text: input.text, at: input.at });
  return { changeId: result.changeId };
}

/**
 * Default indexer: `indexMessage(storeId, demoRunId, counterpartyId, text,
 * sie?, opts?)` from "@/lib/sie", with the import's occurred-at time and
 * fingerprint as the evidence source (sourceKind "chat-import").
 */
async function defaultIndex(storeId: string, counterpartyId: string | null, msg: ChatMessage): Promise<unknown> {
  let demoRunId: string | null = null;
  if (isDatabaseConfigured()) {
    try {
      const store = await getDb().store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
      demoRunId = store?.demoRunId ?? null;
    } catch {
      demoRunId = null;
    }
  }
  return indexMessage(storeId, demoRunId, counterpartyId, msg.body, undefined, {
    occurredAt: msg.at,
    sourceId: fingerprint(storeId, msg),
    sourceKind: "chat-import",
  });
}

// ---------------------------------------------------------------------------
// Processor
// ---------------------------------------------------------------------------

/** Fingerprints read successfully in this process (see module doc comment). */
const PROCESSED = new Set<string>();

/** Test hook: forget the processed registry (store rows are untouched). */
export function __resetChatImportProcessedForTests(): void {
  PROCESSED.clear();
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function processChatImport(
  storeId: string,
  messages: ChatMessage[],
  mapping: Record<string, ParticipantMapping>,
  deps?: {
    read?: (storeId: string, input: { sender: string; text: string; at: string }) => Promise<{ changeId?: string | null } & Record<string, unknown>>;
    index?: (storeId: string, counterpartyId: string | null, msg: ChatMessage) => Promise<unknown>;
  },
): Promise<{
  stored: number;
  duplicates: number;
  processed: number;
  skippedIrrelevant: number;
  skippedSelf: number;
  skippedSystem: number;
  remaining: number;
  indexed: number;
  proposals: { changeId: string | null; sender: string; at: string; body: string }[];
  errors: string[];
}> {
  const read = deps?.read ?? defaultRead;
  const index = deps?.index ?? defaultIndex;

  const sorted = [...messages].sort((a, b) => a.at.localeCompare(b.at) || a.line - b.line);
  const fingerprints = sorted.map((msg) => fingerprint(storeId, msg));
  const existedBefore = await existingFingerprints(storeId, fingerprints);
  const readBefore = await processedFingerprints(storeId, fingerprints);

  const counterpartyBySender: Record<string, string | null> = {};
  for (const [sender, entry] of Object.entries(mapping)) {
    counterpartyBySender[sender] = entry.isSelf ? null : entry.counterpartyId;
  }
  const { saved: stored, duplicates } = await saveImportedMessages(storeId, sorted, counterpartyBySender);

  let processed = 0;
  let skippedIrrelevant = 0;
  let skippedSelf = 0;
  let skippedSystem = 0;
  let remaining = 0;
  let indexed = 0;
  let readAttempts = 0;
  const proposals: { changeId: string | null; sender: string; at: string; body: string }[] = [];
  const errors: string[] = [];

  const seenInBatch = new Set<string>();
  for (let i = 0; i < sorted.length; i += 1) {
    const msg = sorted[i]!;
    const fp = fingerprints[i]!;

    if (msg.system) {
      skippedSystem += 1;
      continue;
    }
    if (seenInBatch.has(fp)) continue;
    seenInBatch.add(fp);

    const entry = mapping[msg.sender];
    if (entry?.isSelf) {
      skippedSelf += 1;
      continue;
    }

    // Already read in a previous run of this process: never re-read (that
    // would save a second, duplicate proposal). Stored-but-unread (a capped
    // earlier run) falls through and is read now.
    if (existedBefore.has(fp) && (PROCESSED.has(fp) || readBefore.has(fp))) continue;

    if (!isBusinessRelevant(msg)) {
      skippedIrrelevant += 1;
      continue;
    }

    if (readAttempts >= MAX_PROCESS_PER_RUN) {
      remaining += 1;
      continue;
    }
    readAttempts += 1;

    let result: ({ changeId?: string | null } & Record<string, unknown>) | null = null;
    try {
      result = await read(storeId, { sender: msg.sender, text: msg.body, at: msg.at.slice(0, 10) });
    } catch (error) {
      errors.push(`Could not read message from ${msg.sender} at ${msg.at}: ${errorText(error)}`);
    }

    if (result !== null) {
      processed += 1;
      proposals.push({ changeId: result?.changeId ?? null, sender: msg.sender, at: msg.at, body: msg.body });
      // Marked durably before indexing on purpose: the agent has saved its proposal,
      // so a retry (even after a restart) must not read it twice. An indexing
      // failure is recorded below but does not un-read the message.
      PROCESSED.add(fp);
      await markProcessed(storeId, [fp]);
    }

    // Index only after a successful read. A read failure (the agent threw) leaves the
    // message unprocessed, so a retry reads and then indexes it; indexing it now would
    // count evidence the agent never accepted and double-report the same SIE outage as
    // both a read error and an index error. The stored ImportedMessage row is still
    // keyword-searchable in the meantime. A read that saves no proposal (changeId null,
    // no throw) still indexes: it was read successfully.
    if (result !== null) {
      try {
        const indexedResult = await index(storeId, entry?.counterpartyId ?? null, msg);
        if (indexedResult !== null) indexed += 1;
      } catch (error) {
        errors.push(`Could not index message from ${msg.sender} at ${msg.at}: ${errorText(error)}`);
      }
    }
  }

  return {
    stored,
    duplicates,
    processed,
    skippedIrrelevant,
    skippedSelf,
    skippedSystem,
    remaining,
    indexed,
    proposals,
    errors,
  };
}
