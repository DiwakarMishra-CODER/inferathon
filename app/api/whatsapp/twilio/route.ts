import { after, type NextRequest } from "next/server";
import { getEnv } from "@/lib/shared/env";
import { receiveAll, twilioArrival, twilioConfig, twilioSignatureOk } from "@/lib/whatsapp";

/**
 * Twilio's WhatsApp sandbox calls this when a message reaches the sandbox number. Refused unless Twilio's signature
 * matches; it answers at once with an empty TwiML reply and reads the message afterwards (replies to the linked phone
 * go out through Twilio's API, after the guard model has read them).
 */
export const dynamic = "force-dynamic";
/** The reading after the answer counts too: a voice note can take a model 30 seconds to wake for. */
export const maxDuration = 120;

/** Twilio's message webhooks are a few kilobytes; anything far bigger isn't one. */
const MAX_BODY = 64 * 1024;
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export async function POST(request: NextRequest): Promise<Response> {
  const config = twilioConfig();
  if (!config) return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("content-length")) > MAX_BODY) return new Response("Too large", { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  const params = Object.fromEntries(new URLSearchParams(raw));
  // Twilio signs the exact URL it was given: the public one, which behind the host may differ from request.url.
  const signature = request.headers.get("x-twilio-signature");
  const urls = [`${getEnv().APP_URL.replace(/\/$/, "")}/api/whatsapp/twilio`, request.nextUrl.href];
  if (!urls.some((u) => twilioSignatureOk(u, params, signature, config.authToken))) return new Response("Bad signature", { status: 401 });

  const arrival = twilioArrival(params);
  if (arrival) after(() => receiveAll([arrival]));
  return new Response(EMPTY, { status: 200, headers: { "content-type": "text/xml" } });
}
