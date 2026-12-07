/**
 * lib/inbox: the inbox agent. The owner forwards what arrived (a WhatsApp text, a voice note, a bill photo, a payment
 * screenshot); small SIE models read it, code checks every number against the shop's own records, and the agent
 * proposes one change to the month, with what it does to the short day. Nothing changes until the owner keeps it.
 * See README.md for the steps and pipeline.ts for the code.
 */
import type { InboxContact, InboxResult, IsoDate, StoreId } from "@/types";
import { SieStopped, isSieConfigured, liveSie, type SieApi } from "@/lib/sie";
import { realNow } from "@/lib/shared/clock";
import { saveProposal } from "./changes";
import { loadInboxContext, type InboxContext } from "./context";
import { readMessage, type InboxInput } from "./pipeline";

export { readMessage, impactWords, type InboxInput } from "./pipeline";
export { resolveDay } from "./dates";
export { demoInboxContext, loadInboxContext, type InboxContext } from "./context";
export { INBOX_SAMPLES, type InboxSample } from "./samples";
export { KIND_WORDS, MODELS as INBOX_MODELS } from "./rules";
export { warmModels, type WarmResult } from "./warm";
export { checkKeep, decideShortPayment, discardChange, isKeepable, keepChange, listCountedPromises, listInboxChanges, type Decision, type ShortPaymentDecision, type StoredChange } from "./changes";

/** Messages one visitor may send in 10 minutes, and all visitors in a day: keeps SIE credit safe on a public link. */
const PER_VISITOR = 15;
const WINDOW_MS = 10 * 60 * 1000;
const PER_DAY = 1_500;

export class InboxBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InboxBusyError";
  }
}

const recent = new Map<StoreId, number[]>();
let day = { key: "", count: 0 };

function takeTurn(storeId: StoreId): void {
  const now = realNow().getTime();
  const key = new Date(now).toISOString().slice(0, 10);
  if (day.key !== key) day = { key, count: 0 };
  if (day.count >= PER_DAY) throw new InboxBusyError("The agent has read a lot of messages today. Try again tomorrow.");
  const mine = (recent.get(storeId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (mine.length >= PER_VISITOR) throw new InboxBusyError("You've sent a lot of messages in a few minutes. Try again in a little while.");
  mine.push(now);
  recent.set(storeId, mine);
  day.count += 1;
}

/** Whether SIE is set up (a key or a server URL). Without it the inbox says so; everything else still works. */
export function isInboxReady(): boolean {
  return isSieConfigured();
}

/**
 * Reads one forwarded message for this visitor's shop and saves what it proposes, waiting for the owner to keep or
 * discard it. Throws InboxBusyError over the limit, SieStopped if SIE refuses.
 */
export async function readForwardedMessage(storeId: StoreId, input: InboxInput): Promise<InboxResult> {
  takeTurn(storeId);
  const result = await readMessage(input, liveSie(), await loadInboxContext(storeId));
  return { ...result, changeId: await saveProposal(storeId, result) };
}

/** The shop's suppliers, customers and staff, for the "who sent it" list. */
export async function listSenders(storeId: StoreId): Promise<InboxContact[]> {
  const ctx = await loadInboxContext(storeId);
  return ctx.contacts.map((c) => ({ kind: c.kind, id: c.id, name: c.name }));
}

/** One message of an exported chat, for readChatMessages. */
export interface ChatInput {
  sender: string;
  text: string;
  sentOn: IsoDate;
}

export interface ChatReading {
  /** One per message read, in the order given; null where the agent couldn't read it. */
  results: (InboxResult | null)[];
  /** Messages not read because the visitor reached the inbox limit. */
  notRead: number;
  /** The shop as of today, to tell a kept promise from a broken one. */
  today: IsoDate;
  openOrders: InboxContext["openOrders"];
}

/** How many chat messages are read at once: quicker than one by one, gentle on SIE. */
const CHAT_AT_ONCE = 3;

/**
 * Reads messages from an exported chat (B10) for this visitor's shop. Each "kal" is read from the day the message was
 * sent. Nothing is saved: old messages make a report of what's still open, not changes waiting on the inbox. Each
 * message takes a turn from the same per-visitor limit as the inbox; over it, the rest are counted as not read.
 */
export async function readChatMessages(storeId: StoreId, messages: readonly ChatInput[], sie: SieApi = liveSie()): Promise<ChatReading> {
  const ctx = await loadInboxContext(storeId);
  const allowed: ChatInput[] = [];
  for (const m of messages) {
    try {
      takeTurn(storeId);
      allowed.push(m);
    } catch (error) {
      if (error instanceof InboxBusyError) break;
      throw error;
    }
  }
  const results: (InboxResult | null)[] = [];
  for (let i = 0; i < allowed.length; i += CHAT_AT_ONCE) {
    const batch = allowed.slice(i, i + CHAT_AT_ONCE);
    const read = await Promise.allSettled(batch.map((m) => readMessage({ sender: m.sender, text: m.text, receivedOn: m.sentOn }, sie, ctx)));
    for (const r of read) {
      if (r.status === "fulfilled") results.push({ ...r.value, changeId: null });
      else if (r.reason instanceof SieStopped) throw r.reason;
      else results.push(null);
    }
  }
  return { results, notRead: messages.length - allowed.length, today: ctx.today, openOrders: ctx.openOrders };
}

/** The shop's name and its contacts' names: enough to tell which side of an exported chat is the shop. */
export async function shopAndContacts(storeId: StoreId): Promise<{ shopName: string; names: string[] }> {
  const ctx = await loadInboxContext(storeId);
  return { shopName: ctx.shopName, names: ctx.contacts.map((c) => c.name) };
}
