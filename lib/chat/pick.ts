import type { IsoDate } from "@/types";
import type { ChatMessage, ParsedChat } from "./parse";

/**
 * B10: which messages of an exported chat go to the inbox agent. Code decides, so small talk ("ok ji", "good
 * morning", a sticker) never costs an SIE call. A message goes on only if it names money: an amount, or a word about
 * paying, owing, bills, orders, rates, adjustments or schemes. Back-to-back messages from one person on one day are
 * joined first ("48k ka" / "kal pakka"), so the agent reads the whole thought once.
 */

/** The most messages one import sends to the agent: each one is several SIE calls. */
export const MAX_FOR_AGENT = 8;
/** The inbox agent reads at most this many characters of one message. */
export const MAX_TEXT = 1_500;

const AMOUNT = /₹|\brs\.?\s?\d|\binr\b|\brupe(?:e|es|ye|y)\b|\b\d+(?:\.\d+)?\s?k\b|\b\d{1,3}(?:,\d{2,3})+\b|\b\d{3,}\b|\b(?:hazar|hazaar|hajar|lakh|lac)\b|रुपय|रुपए|हज़ार|हजार|लाख/i;
const MONEY_WORDS = new RegExp(
  [
    "pay", "paid", "payment", "paisa", "paise", "paisay", "bhej", "bheja", "bhejd", "bhejunga", "de dunga", "de denge", "de dena", "de doonga", "dedunga",
    "udhaar", "udhar", "baki", "baaki", "hisab", "hisaab", "bill", "invoice", "order", "advance", "upi", "utr", "gpay", "phonepe", "paytm", "rate", "bhav",
    "adjust", "kharab", "damage", "damaged", "tuta", "toota", "cashback", "scheme", "discount", "refund", "credit", "khata", "due", "transfer", "cash", "katauti", "kata",
  ].map((w) => `\\b${w.replace(/ /g, "\\s+")}`).join("|") + "|पैसे|पैसा|भेज|उधार|बाकी|हिसाब|बिल|ऑर्डर|भुगतान|रेट|भाव|खराब|एडजस्ट",
  "i",
);
const DELETED = /^(?:this message was deleted|you deleted this message|यह संदेश हटा दिया गया)$/i;

export interface ChatBlock {
  /** The first message's position in the file. */
  index: number;
  sentOn: IsoDate;
  time: string;
  sender: string;
  text: string;
  /** How many chat messages were joined into this one. */
  count: number;
}

export type SkipReason = "own" | "small_talk" | "media" | "deleted" | "over_limit";

export interface ChatPick {
  /** What goes to the agent, oldest first. */
  read: ChatBlock[];
  /** How many messages were skipped, and why: shown to the owner, so nothing is dropped silently. */
  skipped: Record<SkipReason, number>;
  /** Messages in the whole chat. */
  total: number;
}

/** Whether a message names money, so the agent should read it. */
export function namesMoney(text: string): boolean {
  return AMOUNT.test(text) || MONEY_WORDS.test(text);
}

/**
 * Joins back-to-back messages from one person on one day. A reply from the other side, media and deleted messages
 * break a run; messages from `self` (the shop) are never in a block.
 */
export function joinRuns(messages: readonly ChatMessage[], self: string | null = null): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  let last: ChatBlock | null = null;
  for (const m of messages) {
    if (m.media || DELETED.test(m.text) || !m.text || (self !== null && m.sender === self)) {
      last = null;
      continue;
    }
    if (last && last.sender === m.sender && last.sentOn === m.sentOn) {
      last.text = `${last.text}\n${m.text}`;
      last.count += 1;
      continue;
    }
    last = { index: m.index, sentOn: m.sentOn, time: m.time, sender: m.sender, text: m.text, count: 1 };
    blocks.push(last);
  }
  return blocks;
}

/**
 * Picks the messages to read. `self` is the shop's own name in the chat: its messages are the owner's side, never sent
 * to the agent. Over the limit, the newest money messages are read (the latest promise is the one that counts).
 */
export function pickMessages(chat: ParsedChat, self: string | null, limit: number = MAX_FOR_AGENT): ChatPick {
  const skipped: Record<SkipReason, number> = { own: 0, small_talk: 0, media: 0, deleted: 0, over_limit: 0 };
  for (const m of chat.messages) {
    if (self !== null && m.sender === self) skipped.own += 1;
    else if (m.media) skipped.media += 1;
    else if (DELETED.test(m.text)) skipped.deleted += 1;
  }
  const money: ChatBlock[] = [];
  for (const block of joinRuns(chat.messages, self)) {
    if (namesMoney(block.text)) money.push({ ...block, text: block.text.slice(0, MAX_TEXT) });
    else skipped.small_talk += block.count;
  }
  const read = money.slice(-limit);
  // Over the limit, the oldest money messages wait for a second import of a shorter chat.
  skipped.over_limit = money.slice(0, money.length - read.length).reduce((n, b) => n + b.count, 0);
  return { read, skipped, total: chat.messages.length };
}

/**
 * Which participant is the shop: the one whose name holds the shop's name, else the only one who isn't a known
 * supplier, customer or staff member. Null when code can't tell; the owner picks.
 */
export function guessSelf(participants: readonly string[], shopName: string, known: readonly string[]): string | null {
  const shop = shopName.trim().toLowerCase();
  const named = participants.find((p) => shop && p.toLowerCase().includes(shop));
  if (named) return named;
  const knownSet = new Set(known.map((k) => k.toLowerCase()));
  const unknown = participants.filter((p) => !knownSet.has(p.toLowerCase()));
  return participants.length >= 2 && unknown.length === 1 ? unknown[0]! : null;
}
