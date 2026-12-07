import { OUTGOING_GUARD_MODEL, type SieApi } from "@/lib/sie";
import { getSieChatModelId, PII_MODEL } from "@/lib/ai";
import { MODELS } from "./rules";

/**
 * Wakes every SIE model tmrw uses, with the smallest request each takes. SIE Serverless puts a model to sleep after a
 * quiet spell, and waking it takes from 20 seconds to a few minutes: long enough for a judge's first bill photo to
 * fail. /api/warm calls this on a schedule (UptimeRobot) around demos and judging. Each round costs roughly 80 to 100
 * SIE credits. A call that fails still wakes its model, so failures are reported, never thrown.
 */

export interface WarmResult {
  model: string;
  ok: boolean;
  ms: number;
  note: string | null;
}

/** SIE serves an account 4 requests at a time: 3 at once leaves room for a real visitor. */
const AT_ONCE = 3;

/** Half a second of silence as a 16 kHz, 16-bit mono WAV: enough to wake Whisper. */
export function silentWav(seconds = 0.5): Uint8Array {
  const rate = 16_000;
  const samples = Math.round(rate * seconds);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return new Uint8Array(buffer);
}

/** A 1x1 white PNG: enough to wake the OCR model. */
const TINY_PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"));

/** The chat model that writes reminders and answers Ask, when it runs on SIE. */
function chatModel(sie: SieApi): [string, () => Promise<unknown>][] {
  const id = getSieChatModelId();
  return id ? [[id, () => sie.chat(id, "Answer with one word.", "OK?", 4)]] : [];
}

export function warmCalls(sie: SieApi): [string, () => Promise<unknown>][] {
  return [
    [MODELS.speech, () => sie.transcribe(MODELS.speech, { data: silentWav(), format: "wav" })],
    [MODELS.ocr, () => sie.readImage(MODELS.ocr, TINY_PNG)],
    [MODELS.tidy, () => sie.chat(MODELS.tidy, "Answer with one word.", "OK?", 4)],
    [MODELS.sort, () => sie.decide(MODELS.sort, "doodh ka bill 100", "What is this message about?", { bill: "a bill to pay", other: "anything else" })],
    [MODELS.fields, () => sie.fields(MODELS.fields, "doodh ka bill 100", { amount: "an amount of money" })],
    [MODELS.link, () => sie.rerank(MODELS.link, "milk bill", [{ id: "a", text: "milk bill" }])],
    [MODELS.evidence, () => sie.embed(MODELS.evidence, ["milk bill"])],
    [PII_MODEL, () => sie.findPersonal(PII_MODEL, "Ram ji")],
    [OUTGOING_GUARD_MODEL, () => sie.guard(OUTGOING_GUARD_MODEL, "Say hello to the shop owner.", "Namaste.")],
    ...chatModel(sie),
  ];
}

export async function warmModels(sie: SieApi): Promise<WarmResult[]> {
  const calls = warmCalls(sie);
  const results: WarmResult[] = new Array(calls.length);
  let next = 0;
  async function worker() {
    while (next < calls.length) {
      const i = next++;
      const [model, call] = calls[i]!;
      const started = Date.now();
      try {
        await call();
        results[i] = { model, ok: true, ms: Date.now() - started, note: null };
      } catch (error) {
        results[i] = { model, ok: false, ms: Date.now() - started, note: error instanceof Error ? error.message.slice(0, 120) : "failed" };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, calls.length) }, worker));
  return results;
}
