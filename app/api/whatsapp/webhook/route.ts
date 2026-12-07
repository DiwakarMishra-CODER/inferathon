import { after, type NextRequest } from "next/server";
import { arrivalsIn, receiveAll, signatureOk, subscriptionReply, whatsAppConfig } from "@/lib/whatsapp";

/**
 * Meta's WhatsApp Cloud API calls this when a message reaches the shop's number (replies go only to a linked phone).
 * GET is Meta's one-time check of the verify token. POST is refused unless Meta's signature matches the raw body;
 * it answers at once and reads the messages afterwards, because Meta retries a webhook that's slow to answer and
 * a voice note can take a model 30 seconds to wake for.
 */
export const dynamic = "force-dynamic";
/** The reading after the answer counts too: a voice note can take a model 30 seconds to wake for. */
export const maxDuration = 120;

/** Meta's message webhooks are a few kilobytes; anything far bigger isn't one. */
const MAX_BODY = 256 * 1024;

export function GET(request: NextRequest): Response {
  const config = whatsAppConfig();
  if (!config) return new Response("Not found", { status: 404 });
  const challenge = subscriptionReply(request.nextUrl.searchParams, config.verifyToken);
  if (!challenge) return new Response("Forbidden", { status: 403 });
  return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

export async function POST(request: NextRequest): Promise<Response> {
  const config = whatsAppConfig();
  if (!config) return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("content-length")) > MAX_BODY) return new Response("Too large", { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  if (!signatureOk(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) return new Response("Bad signature", { status: 401 });

  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Signed by Meta but not JSON: acknowledge, so it isn't sent again, and read nothing.
  }
  const arrivals = arrivalsIn(body);
  if (arrivals.length > 0) after(() => receiveAll(arrivals));
  return new Response("OK", { status: 200 });
}
