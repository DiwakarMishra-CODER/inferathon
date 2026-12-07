/**
 * lib/inbox: the inbox agent. The owner forwards what arrived (a WhatsApp text, a voice note, a bill photo, a payment
 * screenshot); small SIE models read it, code checks every number against the shop's own records, and the agent
 * proposes one change to the month, with what it does to the short day. Nothing changes until the owner keeps it.
 * See README.md for the steps and pipeline.ts for the code.
 */
import type { InboxContact, InboxResult, StoreId } from "@/types";
import { isSieConfigured, liveSie } from "@/lib/sie";
import { realNow } from "@/lib/shared/clock";
import { saveProposal } from "./changes";
import { loadInboxContext } from "./context";
import { readMessage, type InboxInput } from "./pipeline";

export { readMessage, impactWords, type InboxInput } from "./pipeline";
export { resolveDay } from "./dates";
export { normalizeUtr } from "./documents";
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

/**
 * Reads one message from an imported historical chat for this visitor's shop and saves what it proposes, like
 * `readForwardedMessage` but without the per-visitor `takeTurn` limit: a batch import has its own bounds, and
 * each message carries its own day in `input.at`. Throws SieStopped if SIE refuses, exactly as above.
 */
export async function readImportedMessage(storeId: StoreId, input: InboxInput): Promise<InboxResult> {
  const result = await readMessage(input, liveSie(), await loadInboxContext(storeId));
  return { ...result, changeId: await saveProposal(storeId, result) };
}

/** The shop's suppliers, customers and staff, for the "who sent it" list. */
export async function listSenders(storeId: StoreId): Promise<InboxContact[]> {
  const ctx = await loadInboxContext(storeId);
  return ctx.contacts.map((c) => ({ kind: c.kind, id: c.id, name: c.name }));
}

