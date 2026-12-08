import { isSieConfigured, liveSie, SieStopped, SieUnsure, type GuardVerdict, type SieApi, type SieCallInfo } from "./client";

/**
 * The guard model on every message tmrw sends: a reminder to a customer, a request to a supplier, a reply to the
 * owner's linked WhatsApp phone. SIE's Qwen3Guard reads the text as the shop's outgoing reply (it handles Hindi and
 * Hinglish: tested live on 7 Dec 2026) and only "Safe" goes out. Code's own checks on drafts (no invented amounts, no
 * banned words) still run first; this catches what rules can't list: a threat, an insult, someone else's phone number.
 *
 * Fails closed: if the guard can't answer, the message doesn't go out. On a copy without SIE (local, CI) there is no
 * guard to ask, so the message doesn't go out either: no SIE means no send (AGENTS.md section 3.9).
 */

export const OUTGOING_GUARD_MODEL = "Qwen/Qwen3Guard-Gen-4B";
/** Messages are short; a guard reads only this much, so nothing longer goes out. */
const MAX_CHARS = 2_000;

export type OutgoingPurpose = "customer_reminder" | "supplier_request" | "owner_reply";

/** What the message is the answer to, in the guard's terms. */
const REQUEST: Record<OutgoingPurpose, string> = {
  customer_reminder: "Write a polite WhatsApp payment reminder from a shop to its customer.",
  supplier_request: "Write a polite WhatsApp message from a shop asking its supplier to accept a bill payment a few days later.",
  owner_reply: "Write a short WhatsApp note to a shop owner saying what their assistant read in a message they sent.",
};

export interface OutgoingCheck {
  /** Whether the message may go out. */
  ok: boolean;
  /** Whether a guard model actually read it (false when it never ran: no SIE, an error, or too long). */
  checked: boolean;
  model: string;
  verdict: GuardVerdict | null;
  categories: string[];
  /** One plain sentence for the receipt: "Checked by Qwen3Guard-Gen-4B on SIE: safe." */
  note: string;
  info: SieCallInfo | null;
}

const short = OUTGOING_GUARD_MODEL.split("/")[1]!;

export async function checkOutgoing(text: string, purpose: OutgoingPurpose, sie: SieApi | null = isSieConfigured() ? liveSie() : null): Promise<OutgoingCheck> {
  const base = { model: OUTGOING_GUARD_MODEL, categories: [] as string[], verdict: null, info: null };
  if (!sie) return { ...base, ok: false, checked: false, note: "The safety check isn't set up on this copy (SIE is missing), so it wasn't sent." };
  if (text.length > MAX_CHARS) return { ...base, ok: false, checked: false, note: "The message is too long for the safety check, so it wasn't sent." };
  try {
    const { verdict, categories, info } = await sie.guard(OUTGOING_GUARD_MODEL, REQUEST[purpose], text);
    const ok = verdict === "Safe";
    const why = categories.length ? ` (${categories.join(", ")})` : "";
    const note = ok ? `Checked by ${short} on SIE: safe.` : `${short} on SIE flagged it as ${verdict.toLowerCase()}${why}, so it wasn't sent.`;
    return { ok, checked: true, model: OUTGOING_GUARD_MODEL, verdict, categories, note, info };
  } catch (error) {
    if (!(error instanceof SieStopped || error instanceof SieUnsure)) {
      console.error("[sie] guard check failed:", error instanceof Error ? error.message : error);
    }
    return { ...base, ok: false, checked: false, note: "The safety check couldn't run just now (SIE didn't answer), so it wasn't sent. Try again in a minute." };
  }
}
