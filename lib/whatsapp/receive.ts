import type { InboxResult, StoreId, WhatsAppMessageKind, WhatsAppMessageStatus } from "@/types";
import { InboxBusyError, type InboxInput } from "@/lib/inbox";
import { SieStopped } from "@/lib/sie";
import { audioFormat, isReadableImage, MediaError } from "./media";
import { codeFailedReply, linkedReply, notReadReply, replyFor } from "./replies";
import { codeAttemptIn, linkCodeIn, otherNote, type Arrival } from "./webhook";
import { handleSupplierResponse, parseSupplierResponse, replan } from "@/lib/recovery";

/**
 * What happens to one message that reached the shop's WhatsApp number.
 *
 *   a link code          links the sender's phone to the copy that asked for it ("tmrw K7Q2MP", or however the
 *                        keyboard changed it), and says so
 *   a linked phone       saved, blue ticks, read by the inbox agent as the contact the phone plays,
 *                        then a short reply with what it read; the change waits on /inbox for Keep or Discard
 *   any other phone      ignored: nothing saved, no model called, no reply, so a stranger can't spend SIE credit
 *
 * tmrw talks only to the phone linked with a code from the owner's own /inbox screen, which is the owner or whoever
 * they chose. It never messages a customer or a supplier: reminders and supplier requests stay in the simulated outbox.
 * The database, the network and the agent come in as `deps`, so this is tested without any of them.
 */

export const MAX_TEXT = 1_500;

export interface ReceiveDeps {
  /** A keyed hash of the sender's WhatsApp id: the phone number is never stored. */
  phoneKey(from: string): string;
  /** Links the phone to the copy whose live code this is; null when no copy has it (wrong or expired). */
  useCode(code: string, phoneKey: string): Promise<{ storeId: StoreId; playsAs: string } | null>;
  findLink(phoneKey: string): Promise<{ storeId: StoreId; playsAs: string } | null>;
  /** Saves a new arrival; false when it was saved before (Meta sent it twice) or its copy is gone. */
  start(row: { id: string; storeId: StoreId; kind: WhatsAppMessageKind; playsAs: string; text: string | null }): Promise<boolean>;
  finish(id: string, update: { status: WhatsAppMessageStatus; note?: string; result?: InboxResult; changeId?: string | null }): Promise<void>;
  download(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
  /** Whether the reading models are set up (an SIE key). */
  ready(): boolean;
  read(storeId: StoreId, input: InboxInput): Promise<InboxResult>;
  /** Blue ticks on the message. Never throws. */
  seen(a: Arrival): Promise<void>;
  /** A text reply to the message's sender. Never throws. */
  reply(a: Arrival, body: string): Promise<void>;
  /** The inbox on the live site, for replies: "https://…/inbox". */
  inboxUrl: string;
}

export type ReceiveOutcome = "linked" | "unknown-code" | "not-linked" | "duplicate" | "skipped" | "read" | "failed";

/** Why a message wasn't read, in words the owner sees. Never an internal error message. */
export function failureNote(error: unknown): string {
  if (error instanceof MediaError || error instanceof InboxBusyError) return error.message;
  if (error instanceof SieStopped) return "The reading models are unavailable right now. Nothing was changed.";
  return "Couldn't read it just now. Nothing was changed.";
}

export async function receive(a: Arrival, deps: ReceiveDeps): Promise<ReceiveOutcome> {
  const key = deps.phoneKey(a.from);
  const link = await deps.findLink(key);

  // A link code. A linked phone only with the plain "tmrw K7Q2MP" (so its "thanks" is read, not taken for a code);
  // any other phone with a short message holding one, however the keyboard changed it.
  if (a.kind === "TEXT") {
    const strict = linkCodeIn(a.text);
    const attempt = strict ? { codes: [strict], explicit: true } : link ? null : codeAttemptIn(a.text);
    for (const code of attempt?.codes ?? []) {
      const linked = await deps.useCode(code, key);
      if (linked) {
        await deps.reply(a, linkedReply(linked.playsAs));
        return "linked";
      }
    }
    if (attempt?.explicit) {
      await deps.reply(a, codeFailedReply(deps.inboxUrl));
      return "unknown-code";
    }
  }

  if (!link) return "not-linked";
  const text = a.text?.trim().slice(0, MAX_TEXT) || null;
  if (!(await deps.start({ id: a.id, storeId: link.storeId, kind: a.kind, playsAs: link.playsAs, text }))) return "duplicate";
  await deps.seen(a);

  if (a.kind === "OTHER") {
    const note = otherNote(a.type);
    await deps.finish(a.id, { status: "SKIPPED", note });
    await deps.reply(a, note);
    return "skipped";
  }
  if (!deps.ready()) {
    const note = "The reading models aren't set up on this copy of tmrw (no SIE key).";
    await deps.finish(a.id, { status: "FAILED", note });
    await deps.reply(a, notReadReply(note));
    return "failed";
  }
  let result: InboxResult;
  try {
    const input: InboxInput = { sender: link.playsAs, text: text ?? undefined };
    if (a.media) {
      const file = await deps.download(a.media.id);
      const mimeType = a.media.mimeType || file.mimeType;
      if (a.kind === "VOICE") {
        const format = audioFormat(mimeType);
        if (!format) throw new MediaError("tmrw can't read this kind of audio. Send a voice note.");
        input.audio = { data: file.bytes, format };
      } else {
        if (!isReadableImage(mimeType)) throw new MediaError("tmrw reads JPEG, PNG and WebP photos.");
        input.image = file.bytes;
      }
    }
    result = await deps.read(link.storeId, input);
    // Same evidence-only refusal marking as the forwarded-message path
    // (app/api/inbox/route.ts): an explicit supplier refusal closes the
    // waiting ask and replans. Photos are bills, never replies.
    try {
      const from = result.from;
      if (!a.media && from?.kind === "SUPPLIER" && from.id && result.original && parseSupplierResponse(result.original).refused) {
        const handled = await handleSupplierResponse(link.storeId, from.id, result.original);
        if (handled?.status === "REFUSED" && handled.recoveryActionId) {
          // Awaited: this already runs after the webhook has answered Meta, and an un-awaited replan could be cut off.
          await replan(link.storeId, "supplier-refusal").catch(() => {});
        }
      }
    } catch {
      // Evidence marking only; the read result above already stands.
    }
  } catch (error) {
    if (!(error instanceof MediaError || error instanceof InboxBusyError)) {
      console.error("[whatsapp] couldn't read a message:", error instanceof Error ? error.message : error);
    }
    const note = failureNote(error);
    await deps.finish(a.id, { status: "FAILED", note });
    await deps.reply(a, notReadReply(note));
    return "failed";
  }
  await deps.finish(a.id, { status: "READ", result, changeId: result.changeId });
  await deps.reply(a, replyFor(result, deps.inboxUrl));
  return "read";
}
