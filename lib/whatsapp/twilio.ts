/**
 * WhatsApp through Twilio (its sandbox needs no business verification). Twilio posts each message that reaches the
 * sandbox number to /api/whatsapp/twilio as a form; this turns it into the same Arrival the Meta webhook makes, so
 * receive() (links, the inbox agent, replies to the linked phone only) works unchanged.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { WhatsAppMessageKind } from "@/types";
import { MAX_MEDIA_BYTES, MediaError, type Fetch } from "./media";
import type { Arrival } from "./webhook";

/**
 * True when the header is Twilio's signature of this request: base64 HMAC-SHA1, keyed with the auth token, of the
 * full URL Twilio called followed by every form field (sorted by name) as name then value. Constant-time.
 */
export function twilioSignatureOk(url: string, params: Readonly<Record<string, string>>, header: string | null, authToken: string): boolean {
  if (!header) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", authToken).update(data, "utf8").digest();
  let given: Buffer;
  try {
    given = Buffer.from(header, "base64");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** "whatsapp:+91 98765-43210" -> "919876543210": the same digits-only form Meta sends. */
export function digitsOf(address: string): string {
  return address.replace(/^whatsapp:/, "").replace(/\D/g, "");
}

function kindOf(mimeType: string | null): WhatsAppMessageKind {
  if (!mimeType) return "TEXT";
  if (mimeType.startsWith("audio/")) return "VOICE";
  if (mimeType.startsWith("image/")) return "PHOTO";
  return "OTHER";
}

/** The message in one Twilio webhook, or null when it isn't an incoming WhatsApp message. */
export function twilioArrival(params: Readonly<Record<string, string>>): Arrival | null {
  const id = params.MessageSid ?? params.SmsMessageSid;
  const from = params.From ?? "";
  if (!id || !from.startsWith("whatsapp:")) return null;
  const media = Number(params.NumMedia ?? "0") > 0 && params.MediaUrl0 ? { id: params.MediaUrl0, mimeType: params.MediaContentType0 ?? null } : null;
  const kind = media ? kindOf(media.mimeType) : "TEXT";
  const text = (params.Body ?? "").trim() || null;
  if (!media && !text) return null;
  return {
    id,
    from: digitsOf(from),
    kind,
    text,
    media,
    type: media?.mimeType ?? "text",
    // The sandbox number the message reached: replies go out from it.
    phoneNumberId: params.To ?? null,
  };
}

const basic = (sid: string, token: string) => `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;

/** A photo or voice note from Twilio's media URL (it redirects to a signed copy), capped like Meta's. */
export async function downloadTwilioMedia(url: string, sid: string, token: string, fetchImpl: Fetch = fetch): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (!/^https:\/\/api\.twilio\.com\//.test(url)) throw new MediaError("That file didn't come from Twilio.");
  const res = await fetchImpl(url, { headers: { authorization: basic(sid, token) }, redirect: "follow" });
  if (!res.ok) throw new MediaError("tmrw couldn't download that file from WhatsApp. Send it again.");
  const size = Number(res.headers.get("content-length"));
  if (Number.isFinite(size) && size > MAX_MEDIA_BYTES) throw new MediaError("That file is over 4 MB. Send a smaller photo or a shorter voice note.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_MEDIA_BYTES) throw new MediaError("That file is over 4 MB. Send a smaller photo or a shorter voice note.");
  return { bytes, mimeType: res.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream" };
}

/** Sends a text through Twilio from the sandbox number. False on any failure: a reply is never worth an error. */
export async function sendTwilioText(sid: string, token: string, fromAddress: string, toDigits: string, body: string, fetchImpl: Fetch = fetch): Promise<boolean> {
  try {
    const form = new URLSearchParams({ From: fromAddress, To: `whatsapp:+${toDigits}`, Body: body.slice(0, 1500) });
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: { authorization: basic(sid, token), "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) console.error(`[whatsapp] Twilio refused a reply (${res.status})`);
    return res.ok;
  } catch (error) {
    console.error("[whatsapp] couldn't reach Twilio:", error instanceof Error ? error.message : error);
    return false;
  }
}
