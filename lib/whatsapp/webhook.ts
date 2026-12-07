import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { WhatsAppMessageKind } from "@/types";

/**
 * What Meta's WhatsApp Cloud API sends to the webhook, read by code. Pure functions: no database, no network.
 *
 * Meta proves each POST is theirs with X-Hub-Signature-256: "sha256=" and an HMAC-SHA256 of the raw body, keyed with
 * the app secret. Anything without a valid signature is refused before its body is even parsed.
 */

/** A message as the agent needs it. Media arrives as an id; lib/whatsapp/media.ts downloads it. */
export interface Arrival {
  /** WhatsApp's message id ("wamid.…"). */
  id: string;
  /** The sender's WhatsApp id: their phone number, digits only. Used for the link, never stored. */
  from: string;
  kind: WhatsAppMessageKind;
  /** The text, or a photo's caption. */
  text: string | null;
  media: { id: string; mimeType: string | null } | null;
  /** "sticker", "document", "location": what an OTHER message was. */
  type: string;
  /** The shop's number it reached (Meta's phone number id): replies go out from it. */
  phoneNumberId: string | null;
}

/** True when the header is Meta's signature of exactly these bytes. Constant-time, and false for anything malformed. */
export function signatureOk(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Meta's one-time check when the webhook is set up: GET ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=….
 * Returns the challenge to echo back, or null when the token is wrong.
 */
export function subscriptionReply(params: URLSearchParams, verifyToken: string): string | null {
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge");
  if (params.get("hub.mode") !== "subscribe" || !challenge || !/^[\w-]{1,200}$/.test(challenge)) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}

const media = z.object({ id: z.string().min(1).max(200), mime_type: z.string().max(100).optional(), caption: z.string().optional() });
const message = z.object({
  id: z.string().min(1).max(200),
  from: z.string().regex(/^\d{6,20}$/),
  type: z.string().max(40),
  text: z.object({ body: z.string() }).optional(),
  image: media.optional(),
  audio: media.optional(),
});
const payload = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({ metadata: z.object({ phone_number_id: z.string().max(40) }).optional(), messages: z.array(z.unknown()).optional() }),
        }),
      ),
    }),
  ),
});

/** Types that are never worth a row: a thumbs-up on an earlier message, WhatsApp's own notices. */
const IGNORED = new Set(["reaction", "system", "ephemeral", "request_welcome"]);

/**
 * The messages in one webhook call. Delivery receipts ("sent", "read") carry no messages and give an empty list; one
 * odd message never drops the others.
 */
export function arrivalsIn(body: unknown): Arrival[] {
  const parsed = payload.safeParse(body);
  if (!parsed.success) return [];
  const out: Arrival[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const phoneNumberId = change.value.metadata?.phone_number_id ?? null;
      for (const raw of change.value.messages ?? []) {
        const m = message.safeParse(raw);
        if (!m.success || IGNORED.has(m.data.type)) continue;
        const { id, from, type } = m.data;
        const base = { id, from, type, phoneNumberId };
        if (type === "text" && m.data.text) out.push({ ...base, kind: "TEXT", text: m.data.text.body, media: null });
        else if (type === "image" && m.data.image)
          out.push({ ...base, kind: "PHOTO", text: m.data.image.caption?.trim() || null, media: { id: m.data.image.id, mimeType: m.data.image.mime_type ?? null } });
        else if (type === "audio" && m.data.audio) out.push({ ...base, kind: "VOICE", text: null, media: { id: m.data.audio.id, mimeType: m.data.audio.mime_type ?? null } });
        else out.push({ ...base, kind: "OTHER", text: null, media: null });
      }
    }
  }
  return out;
}

/** Letters and digits that can't be mixed up when typed: no 0/O, 1/I/L. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;
const LINK = new RegExp(`^\\s*tmrw\\s+([${CODE_ALPHABET}]{${CODE_LENGTH}})\\s*[.!]?\\s*$`, "i");

/** "tmrw K7Q2MP" (any case): the code that links this phone to a copy of the shop. */
export function linkCodeIn(text: string | null): string | null {
  const m = text ? LINK.exec(text) : null;
  return m ? m[1]!.toUpperCase() : null;
}

const CODE_WORD = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`, "i");
/** What a phone's keyboard may turn "tmrw" into. */
const TMRW_WORD = /^(?:tmrw|tmr|tmw|tmrow|tomorrow|tomorow|tommorow|tommorrow)$/i;

export interface CodeAttempt {
  /** Words that could be a code, upper-cased. */
  codes: string[];
  /** Whether the message clearly meant a code ("tmrw …"), so a wrong one deserves an answer. */
  explicit: boolean;
}

/**
 * A short message that may hold a link code, however the phone's keyboard changed it: "Tomorrow k7q2mp 🙏",
 * "K7Q2MP". Only a code that's live links anything; a wrong one is answered only when the message said "tmrw".
 */
export function codeAttemptIn(text: string | null): CodeAttempt | null {
  const words = (text ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0 || words.length > 4) return null;
  const codes = [...new Set(words.filter((w) => CODE_WORD.test(w)).map((w) => w.toUpperCase()))];
  return codes.length ? { codes, explicit: words.some((w) => TMRW_WORD.test(w)) } : null;
}

/** What tmrw tells the owner about a message it doesn't read. */
export function otherNote(type: string): string {
  if (type === "document") return "A document: send a bill as a photo, and tmrw reads it.";
  if (type === "video") return "A video: tmrw reads texts, voice notes and photos.";
  if (type === "sticker") return "A sticker: nothing to read.";
  return `tmrw reads texts, voice notes and photos, not this (${type.replace(/[^a-z_]/gi, "").slice(0, 20) || "unknown"}).`;
}
