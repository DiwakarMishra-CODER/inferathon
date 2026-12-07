import { after, type NextRequest } from "next/server";
import { getEnv } from "@/lib/shared/env";
import { receiveForTwilio, twilioArrival, twilioConfig, twilioSignatureOk } from "@/lib/whatsapp";

/**
 * Twilio's WhatsApp sandbox calls this when a message reaches the sandbox number. Refused unless Twilio's signature
 * matches. It reads the message and replies in its own answer (TwiML), after the guard model has read the reply;
 * a reading slower than about 11 s carries on in the background and the phone gets no reply.
 */
export const dynamic = "force-dynamic";
/** The reading after the answer counts too: a voice note can take a model 30 seconds to wake for. */
export const maxDuration = 120;

/** Twilio's message webhooks are a few kilobytes; anything far bigger isn't one. */
const MAX_BODY = 64 * 1024;
const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Twilio's answer format: an empty <Response/>, or one <Message> that Twilio sends back to the phone. */
function twiml(message: string | null): Response {
  const body = message ? `<Message>${xml(message)}</Message>` : "";
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { status: 200, headers: { "content-type": "text/xml; charset=utf-8" } });
}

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
  if (!arrival) return twiml(null);
  // Read it now and reply in this answer (Twilio's trial number refuses free text through its API). A slow reading
  // finishes in the background and still lands on /inbox.
  const { reply, later } = receiveForTwilio(arrival);
  after(() => later);
  return twiml(await reply);
}
