import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { INBOX_SAMPLES, InboxBusyError, isInboxReady, readForwardedMessage, type InboxInput } from "@/lib/inbox";
import { SieStopped } from "@/lib/sie";

/**
 * The inbox agent: one forwarded message (text, a voice note or a photo) read for this visitor's shop. Nothing is
 * saved. Files arrive as base64 data URLs. Limited per visitor inside lib/inbox, so a public link can't run up SIE credit.
 */
/** Vercel refuses a request over 4.5 MB, and a 3 MB file is 4 MB once the browser base64-encodes it. */
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const dataUrl = z.string().max(Math.ceil((MAX_FILE_BYTES * 4) / 3) + 100).regex(/^data:[\w/+.-]+;base64,/);
const body = z
  .object({
    sender: z.string().trim().min(1).max(80),
    text: z.string().trim().max(1_500).optional(),
    sampleId: z.string().max(40).optional(),
    audio: dataUrl.optional(),
    audioName: z.string().max(120).optional(),
    image: dataUrl.optional(),
  })
  .refine((b) => b.text || b.sampleId || b.audio || b.image, "Send a message, a voice note or a photo.");

function bytesOf(url: string): Uint8Array {
  return new Uint8Array(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
}

/** wav, mp3, m4a, ogg/opus (WhatsApp voice notes), from the file name or the data URL's type. */
function audioFormat(url: string, name?: string): string {
  const ext = name?.split(".").pop()?.toLowerCase();
  if (ext && /^(?:wav|mp3|m4a|ogg|opus|webm|flac|aac)$/.test(ext)) return ext === "opus" ? "ogg" : ext;
  const type = /^data:audio\/([\w.+-]+);/.exec(url)?.[1] ?? "wav";
  return { mpeg: "mp3", "x-m4a": "m4a", mp4: "m4a", "x-wav": "wav" }[type] ?? type;
}

/** A sleeping SIE model can take minutes to wake; SIE gives up after 60 s and the agent asks to try again. */
export const maxDuration = 120;

export async function POST(request: NextRequest) {
  if (!isInboxReady()) return NextResponse.json({ error: "The inbox agent isn't set up yet: SIE_API_KEY is missing." }, { status: 503 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "That message couldn't be read." }, { status: 400 });
  const b = parsed.data;

  const input: InboxInput = { sender: b.sender, text: b.text };
  if (b.sampleId) {
    const sample = INBOX_SAMPLES.find((s) => s.id === b.sampleId);
    if (!sample) return NextResponse.json({ error: "No such sample." }, { status: 400 });
    if (sample.audioFile) {
      const file = await readFile(path.join(process.cwd(), "public", "samples", path.basename(sample.audioFile)));
      input.audio = { data: new Uint8Array(file), format: "wav" };
    }
    if (sample.imageFile) {
      const file = await readFile(path.join(process.cwd(), "public", "samples", path.basename(sample.imageFile)));
      input.image = new Uint8Array(file);
    }
  }
  if (b.audio) {
    const data = bytesOf(b.audio);
    if (data.byteLength > MAX_FILE_BYTES) return NextResponse.json({ error: "That voice note is over 3 MB." }, { status: 413 });
    input.audio = { data, format: audioFormat(b.audio, b.audioName) };
  }
  if (b.image) {
    const data = bytesOf(b.image);
    if (data.byteLength > MAX_FILE_BYTES) return NextResponse.json({ error: "That photo is over 3 MB." }, { status: 413 });
    input.image = data;
  }

  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    return NextResponse.json({ result: await readForwardedMessage(storeId, input) });
  } catch (error) {
    if (error instanceof InboxBusyError) return NextResponse.json({ error: error.message }, { status: 429 });
    if (error instanceof SieStopped) {
      console.error("[inbox] SIE refused:", error.message);
      return NextResponse.json({ error: "The reading models are unavailable right now. Nothing was changed." }, { status: 503 });
    }
    console.error("[inbox] could not read the message:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Couldn't read that message just now. Nothing was changed." }, { status: 500 });
  }
}
