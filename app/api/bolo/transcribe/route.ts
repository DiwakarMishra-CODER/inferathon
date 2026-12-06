import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getVisitorStoreId } from "@/lib/demo";
import {
  BOLO_AUDIO_DATA_URL,
  BOLO_MAX_AUDIO_BYTES,
  BoloValidationError,
  allowBoloTranscription,
  allowBoloTranscriptionByIp,
  boloAudioFormat,
  transcribeBoloAudio,
  validateBoloAudio,
} from "@/lib/bolo";
import { SieStopped, SieUnsure, isSieConfigured, liveSie } from "@/lib/sie";

/** Reading with SIE or drafting with Gemini can take longer than a host's default limit. */
export const maxDuration = 60;

/**
 * Bolo transcription: one short recording (a data URL) read as text by SIE Whisper. Nothing is saved, nothing
 * is sent and no money moves; the transcript goes back to the browser to answer as a typed question would.
 * Rate-limited per visitor inside lib/bolo, so a public link can't run up SIE credit.
 *
 * Cross-store safety: the storeId used for the rate limit comes ONLY from the visitor cookie
 * (getVisitorStoreId), never from the request body.
 */
const MAX_BODY_CHARS = Math.ceil((BOLO_MAX_AUDIO_BYTES * 4) / 3) + 100;
const dataUrl = z.string().max(MAX_BODY_CHARS).regex(BOLO_AUDIO_DATA_URL);
const body = z.object({
  audio: dataUrl,
  audioName: z.string().max(120).optional(),
  // A generous ceiling for the field itself; the 30-second rule is enforced in transcribeBoloAudio.
  durationMs: z.number().int().min(0).max(10 * 60_000).optional(),
});

function bytesOf(url: string): Uint8Array {
  return new Uint8Array(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
}

/**
 * The recording's format from the data URL's MIME type first (the browser wrote it), falling back to the
 * file name. The name is client-supplied, so it must not override a contradictory MIME type.
 */
function formatFor(url: string, name?: string): string {
  const mime = /^data:([^;,]+);/.exec(url)?.[1] ?? "";
  const byMime = boloAudioFormat(mime);
  if (byMime) return byMime;
  return name ? (boloAudioFormat(name) ?? "") : "";
}

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || request.headers.get("x-real-ip") || "unknown").slice(0, 128);
}

export async function POST(request: NextRequest) {
  // Reject an oversize body from its header before parsing it into memory.
  const contentLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_CHARS + 8_192) {
    return NextResponse.json({ error: "That recording is over 4 MB. Try a shorter one." }, { status: 413 });
  }
  if (!isSieConfigured()) {
    return NextResponse.json(
      { error: "Voice reading is not set up yet: the speech model key is missing. Type your question below instead." },
      { status: 503 },
    );
  }
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send a short recording to read." }, { status: 400 });
  const b = parsed.data;

  const data = bytesOf(b.audio);
  if (data.byteLength > BOLO_MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "That recording is over 4 MB. Try a shorter one." }, { status: 413 });
  }
  // Local checks first, so invalid recordings spend no rate-limit quota and no model call.
  try {
    validateBoloAudio({ data, format: formatFor(b.audio, b.audioName), durationMs: b.durationMs });
  } catch (error) {
    if (error instanceof BoloValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  const storeId = await getVisitorStoreId();
  if (!allowBoloTranscriptionByIp(clientIp(request)) || !allowBoloTranscription(storeId)) {
    return NextResponse.json(
      { error: "You've recorded a lot in a few minutes. Try again in a little while, or type your question." },
      { status: 429 },
    );
  }

  try {
    const result = await transcribeBoloAudio(
      { data, format: formatFor(b.audio, b.audioName), durationMs: b.durationMs },
      liveSie(),
    );
    return NextResponse.json({ transcript: result.transcript, info: result.info });
  } catch (error) {
    if (error instanceof BoloValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof SieStopped) {
      console.error("[bolo] speech model refused:", error.name);
      return NextResponse.json(
        { error: "The speech model refused to read that recording. Nothing was changed." },
        { status: 503 },
      );
    }
    if (error instanceof SieUnsure) {
      return NextResponse.json({ error: "Couldn't read that recording just now. Nothing was changed." }, { status: 502 });
    }
    console.error("[bolo] could not transcribe:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Couldn't read that recording just now. Nothing was changed." }, { status: 500 });
  }
}
