import { GRAPH_VERSION, type Fetch } from "./media";

/**
 * The only two things tmrw sends to WhatsApp, both to the linked phone only (receive.ts decides who): blue ticks once
 * the message is saved, and a short reply. Neither ever throws: a reply that can't be sent (an expired token, Meta
 * down) is logged, and the message is still read and saved.
 *
 * Meta delivers replies only for a verified business. Ours isn't (it's a hackathon project), so Meta accepts each
 * reply and then reports it failed (error 131031, "Business Account locked"); blue ticks still work. No "typing…":
 * it would promise a reply that never comes.
 */

const MESSAGES = (phoneNumberId: string) => `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
/** WhatsApp's limit for one text message. */
const MAX_BODY = 4_096;

async function post(phoneNumberId: string, payload: object, accessToken: string, fetchImpl: Fetch, what: string): Promise<boolean> {
  try {
    const res = await fetchImpl(MESSAGES(phoneNumberId), {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) return true;
    // Meta's error code only: its message can quote the phone number.
    const code = ((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code;
    console.error(`[whatsapp] ${what} not sent: HTTP ${res.status}${typeof code === "number" ? ` (Meta error ${code})` : ""}`);
    return false;
  } catch (error) {
    console.error(`[whatsapp] ${what} not sent:`, error instanceof Error ? error.message : error);
    return false;
  }
}

/** Blue ticks on the message: tmrw has it. */
export function markSeen(phoneNumberId: string, messageId: string, accessToken: string, fetchImpl: Fetch = fetch): Promise<boolean> {
  return post(phoneNumberId, { messaging_product: "whatsapp", status: "read", message_id: messageId }, accessToken, fetchImpl, "blue ticks");
}

/** A text reply, shown in WhatsApp as an answer to the message it's about. */
export function sendText(phoneNumberId: string, to: string, body: string, replyTo: string | null, accessToken: string, fetchImpl: Fetch = fetch): Promise<boolean> {
  return post(
    phoneNumberId,
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: body.slice(0, MAX_BODY) },
      ...(replyTo ? { context: { message_id: replyTo } } : {}),
    },
    accessToken,
    fetchImpl,
    "reply",
  );
}
