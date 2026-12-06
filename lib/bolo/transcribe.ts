import { INBOX_MODELS } from "@/lib/inbox";
import type { SieApi, SieCallInfo } from "@/lib/sie";

/**
 * Bolo speech to text: one short recording of a question, read by the same SIE speech model the inbox agent uses
 * for voice notes (INBOX_MODELS.speech). Code checks the size, length and format before any model call, and
 * checks the transcript is not empty after it. Nothing is saved and no money moves here.
 */

export const BOLO_MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const BOLO_MAX_DURATION_MS = 30_000;
export const BOLO_AUDIO_FORMATS = ["wav", "mp3", "m4a", "ogg", "opus", "webm", "flac", "aac"] as const;

/**
 * A browser recording sent as a base64 audio data URL. Chrome and Firefox name their first MediaRecorder
 * candidate "audio/webm;codecs=opus", so MIME parameters between the essence and ";base64" must be allowed;
 * the essence itself must be audio/*. (A stricter essence-only pattern rejected every real Chrome recording.)
 */
export const BOLO_AUDIO_DATA_URL = /^data:audio\/[\w/+.-]+(?:;[\w=+.-]+)*;base64,/;

export class BoloValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoloValidationError";
  }
}

/** MIME subtype or bare extension to the format SIE accepts. Opus rides in an Ogg container, so it maps to "ogg". */
const FORMAT_MAP: Record<string, string> = {
  wav: "wav",
  wave: "wav",
  "x-wav": "wav",
  mp3: "mp3",
  mpeg: "mp3",
  "x-mpeg": "mp3",
  m4a: "m4a",
  "x-m4a": "m4a",
  mp4: "m4a",
  "x-mp4": "m4a",
  ogg: "ogg",
  opus: "ogg",
  "x-opus": "ogg",
  webm: "webm",
  flac: "flac",
  "x-flac": "flac",
  aac: "aac",
  "x-aac": "aac",
};

/**
 * Normalises a MIME type ("audio/webm;codecs=opus" -> "webm"), a bare extension ("opus" -> "ogg"), a dotted
 * extension (".webm" -> "webm") or a file name ("voice.note.m4a" -> "m4a") to a SIE audio format, else null.
 * Parameters after ";" are stripped and everything is lowercased first.
 */
export function boloAudioFormat(mimeOrExt: string): string | null {
  const raw = mimeOrExt.trim().toLowerCase().split(";")[0]?.trim() ?? "";
  if (!raw) return null;
  let token: string;
  if (raw.includes("/")) {
    token = raw.split("/").pop()?.trim() ?? "";
  } else if (raw.includes(".")) {
    token = raw.split(".").pop()?.trim() ?? "";
  } else {
    token = raw;
  }
  return FORMAT_MAP[token] ?? null;
}

export interface BoloAudioInput {
  data: Uint8Array;
  format: string;
  durationMs?: number;
}

/**
 * The cheap local checks (no model call): non-empty, at most 4 MB, at most 30 seconds when the client reports
 * a duration, and a supported format. Returns the normalised SIE format. The duration is client-reported -
 * the server cannot hear the file - so rate limits bound the cost of a lying client (see limit.ts).
 */
export function validateBoloAudio(input: BoloAudioInput): string {
  if (!input.data || input.data.byteLength === 0) {
    throw new BoloValidationError("That recording was empty. Try speaking a little longer.");
  }
  if (input.data.byteLength > BOLO_MAX_AUDIO_BYTES) {
    throw new BoloValidationError("That recording is over 4 MB. Try a shorter one.");
  }
  if (input.durationMs !== undefined && input.durationMs > BOLO_MAX_DURATION_MS) {
    throw new BoloValidationError("That recording is longer than 30 seconds. Try a shorter question.");
  }
  const format = boloAudioFormat(input.format);
  if (!format || !(BOLO_AUDIO_FORMATS as readonly string[]).includes(format)) {
    throw new BoloValidationError("That recording format isn't supported. Try WAV, MP3, M4A, OGG or WebM.");
  }
  return format;
}

/**
 * Transcribes one Bolo recording. Throws BoloValidationError for an empty or oversize recording, one over
 * 30 seconds (when the client reports a duration), an unsupported format, or an empty transcript. SIE errors
 * (SieStopped / SieUnsure) pass through unchanged for the route to map.
 */
export async function transcribeBoloAudio(
  input: BoloAudioInput,
  sie: SieApi,
): Promise<{ transcript: string; info: SieCallInfo }> {
  const format = validateBoloAudio(input);
  const result = await sie.transcribe(INBOX_MODELS.speech, { data: input.data, format });
  const transcript = result.text.trim();
  if (!transcript) {
    throw new BoloValidationError("That recording was empty. Try speaking a little longer.");
  }
  return { transcript, info: result.info };
}
