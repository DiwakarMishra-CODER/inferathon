import type { InboxResult, StoreId, WhatsAppMessageKind, WhatsAppMessageStatus } from "@/types";
import { InboxBusyError, type InboxInput } from "@/lib/inbox";
import { SieStopped } from "@/lib/sie";
import { audioFormat, isReadableImage, MediaError } from "./media";
import { linkCodeIn, otherNote, type Arrival } from "./webhook";
import { handleSupplierResponse, parseSupplierResponse, replan } from "@/lib/recovery";

/**
 * What happens to one message that reached the shop's WhatsApp number. Receive only: nothing here ever replies.
 *
 *   "tmrw K7Q2MP"        links the sender's phone to the copy that asked for that code
 *   a linked phone       saved, then read by the inbox agent as the contact the phone plays; the reading waits on
 *                        /inbox for the owner to keep or discard, like a forwarded message
 *   any other phone      ignored: nothing saved, no model called, so a stranger can't spend SIE credit
 *
 * The database, the download and the agent come in as `deps`, so this is tested without any of them.
 */

export const MAX_TEXT = 1_500;

export interface ReceiveDeps {
  /** A keyed hash of the sender's WhatsApp id: the phone number is never stored. */
  phoneKey(from: string): string;
  /** Links the phone to the copy whose live code this is; null when no copy has it (wrong or expired). */
  useCode(code: string, phoneKey: string): Promise<StoreId | null>;
  findLink(phoneKey: string): Promise<{ storeId: StoreId; playsAs: string } | null>;
  /** Saves a new arrival; false when it was saved before (Meta sent it twice) or its copy is gone. */
  start(row: { id: string; storeId: StoreId; kind: WhatsAppMessageKind; playsAs: string; text: string | null }): Promise<boolean>;
  finish(id: string, update: { status: WhatsAppMessageStatus; note?: string; result?: InboxResult; changeId?: string | null }): Promise<void>;
  download(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
  /** Whether the reading models are set up (an SIE key). */
  ready(): boolean;
  read(storeId: StoreId, input: InboxInput): Promise<InboxResult>;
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
  const code = a.kind === "TEXT" ? linkCodeIn(a.text) : null;
  if (code) return (await deps.useCode(code, key)) ? "linked" : "unknown-code";

  const link = await deps.findLink(key);
  if (!link) return "not-linked";
  const text = a.text?.trim().slice(0, MAX_TEXT) || null;
  if (!(await deps.start({ id: a.id, storeId: link.storeId, kind: a.kind, playsAs: link.playsAs, text }))) return "duplicate";

  if (a.kind === "OTHER") {
    await deps.finish(a.id, { status: "SKIPPED", note: otherNote(a.type) });
    return "skipped";
  }
  if (!deps.ready()) {
    await deps.finish(a.id, { status: "FAILED", note: "The reading models aren't set up on this copy of tmrw (no SIE key)." });
    return "failed";
  }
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
    const result = await deps.read(link.storeId, input);
    // Same evidence-only refusal marking as the forwarded-message path
    // (app/api/inbox/route.ts): an explicit supplier refusal closes the
    // waiting ask and replans. Photos are bills, never replies.
    try {
      const from = result.from;
      if (!a.media && from?.kind === "SUPPLIER" && from.id && result.original && parseSupplierResponse(result.original).refused) {
        const handled = await handleSupplierResponse(link.storeId, from.id, result.original);
        if (handled?.status === "REFUSED" && handled.recoveryActionId) {
          void replan(link.storeId, "supplier-refusal").catch(() => {});
        }
      }
    } catch {
      // Evidence marking only; the read result above already stands.
    }
    await deps.finish(a.id, { status: "READ", result, changeId: result.changeId });
    return "read";
  } catch (error) {
    if (!(error instanceof MediaError || error instanceof InboxBusyError)) {
      console.error("[whatsapp] couldn't read a message:", error instanceof Error ? error.message : error);
    }
    await deps.finish(a.id, { status: "FAILED", note: failureNote(error) });
    return "failed";
  }
}
