import { describe, expect, it, vi } from "vitest";
import { INBOX_MODELS } from "@/lib/inbox";
import type { SieApi } from "@/lib/sie";
import {
  BOLO_AUDIO_DATA_URL,
  BOLO_MAX_AUDIO_BYTES,
  BOLO_MAX_DURATION_MS,
  BoloValidationError,
  boloAudioFormat,
  transcribeBoloAudio,
  validateBoloAudio,
} from "./transcribe";

function fakeSie(text: string) {
  const calls: { model: string; format: string; byteLength: number }[] = [];
  const transcribe = vi.fn(async (model: string, audio: { data: Uint8Array; format: string }) => {
    calls.push({ model, format: audio.format, byteLength: audio.data.byteLength });
    return { text, info: { model, ms: 12, credits: 3 } };
  });
  const unused = async (): Promise<never> => {
    throw new Error("not used in this test");
  };
  const sie: SieApi = {
    transcribe,
    readImage: unused,
    chat: unused,
    decide: unused,
    fields: unused,
    embed: unused,
    rerank: unused,
    findPersonal: unused,
    guard: unused,
  };
  return { sie, calls, transcribe };
}

const smallAudio = new Uint8Array([1, 2, 3]);

describe("boloAudioFormat", () => {
  it("normalises bare extensions and MIME types to SIE formats", () => {
    expect(
      [
        boloAudioFormat("webm"),
        boloAudioFormat("opus"),
        boloAudioFormat(".WAV"),
        boloAudioFormat("audio/webm;codecs=opus"),
        boloAudioFormat("audio/mp4"),
        boloAudioFormat("audio/x-m4a"),
        boloAudioFormat("audio/mpeg"),
        boloAudioFormat("audio/x-wav"),
        boloAudioFormat("audio/ogg"),
        boloAudioFormat("audio/aac"),
        boloAudioFormat("audio/flac"),
        boloAudioFormat("voice.note.m4a"),
        boloAudioFormat(""),
        boloAudioFormat("exe"),
        boloAudioFormat("text/plain"),
      ],
    ).toEqual(["webm", "ogg", "wav", "webm", "m4a", "m4a", "mp3", "wav", "ogg", "aac", "flac", "m4a", null, null, null]);
  });
});

describe("BOLO_AUDIO_DATA_URL", () => {
  it("accepts the data URLs real browsers send, including Chrome's codecs parameter", () => {
    expect(BOLO_AUDIO_DATA_URL.test("data:audio/webm;codecs=opus;base64,AAAA")).toBe(true);
    expect(BOLO_AUDIO_DATA_URL.test("data:audio/webm;base64,AAAA")).toBe(true);
    expect(BOLO_AUDIO_DATA_URL.test("data:audio/mp4;base64,AAAA")).toBe(true);
    expect(BOLO_AUDIO_DATA_URL.test("data:audio/ogg;codecs=opus;base64,AAAA")).toBe(true);
  });

  it("rejects non-audio data URLs", () => {
    expect(BOLO_AUDIO_DATA_URL.test("data:text/html;base64,AAAA")).toBe(false);
    expect(BOLO_AUDIO_DATA_URL.test("data:application/octet-stream;base64,AAAA")).toBe(false);
  });
});

describe("validateBoloAudio", () => {
  it("returns the normalised format and rejects bad duration without any model call", () => {
    expect(validateBoloAudio({ data: smallAudio, format: "audio/webm;codecs=opus" })).toBe("webm");
    expect(() => validateBoloAudio({ data: smallAudio, format: "wav", durationMs: BOLO_MAX_DURATION_MS + 1 })).toThrow(
      BoloValidationError,
    );
  });
});

describe("transcribeBoloAudio", () => {
  it("transcribes a wav recording and returns the trimmed transcript with its call info", async () => {
    const { sie, calls } = fakeSie("  Shubh Vivah ka kitna pending hai?  ");
    const result = await transcribeBoloAudio({ data: smallAudio, format: "wav" }, sie);
    expect(result).toEqual({
      transcript: "Shubh Vivah ka kitna pending hai?",
      info: { model: INBOX_MODELS.speech, ms: 12, credits: 3 },
    });
    expect(calls).toEqual([{ model: INBOX_MODELS.speech, format: "wav", byteLength: 3 }]);
  });

  it("passes normalised webm and mp4 formats to SIE", async () => {
    const webm = fakeSie("hello");
    await transcribeBoloAudio({ data: smallAudio, format: "audio/webm;codecs=opus" }, webm.sie);
    expect(webm.calls[0]?.format).toBe("webm");

    const mp4 = fakeSie("hello");
    await transcribeBoloAudio({ data: smallAudio, format: "audio/mp4" }, mp4.sie);
    expect(mp4.calls[0]?.format).toBe("m4a");

    const opus = fakeSie("hello");
    await transcribeBoloAudio({ data: smallAudio, format: "opus" }, opus.sie);
    expect(opus.calls[0]?.format).toBe("ogg");
  });

  it("rejects empty audio before any model call", async () => {
    const { sie, transcribe } = fakeSie("hello");
    await expect(transcribeBoloAudio({ data: new Uint8Array(0), format: "wav" }, sie)).rejects.toBeInstanceOf(
      BoloValidationError,
    );
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("rejects audio over 4 MB before any model call", async () => {
    const { sie, transcribe } = fakeSie("hello");
    await expect(
      transcribeBoloAudio({ data: new Uint8Array(BOLO_MAX_AUDIO_BYTES + 1), format: "wav" }, sie),
    ).rejects.toBeInstanceOf(BoloValidationError);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("rejects a recording over 30 seconds, and allows exactly 30 seconds", async () => {
    const { sie, transcribe } = fakeSie("hello");
    await expect(
      transcribeBoloAudio({ data: smallAudio, format: "wav", durationMs: BOLO_MAX_DURATION_MS + 1 }, sie),
    ).rejects.toBeInstanceOf(BoloValidationError);
    expect(transcribe).not.toHaveBeenCalled();
    await expect(
      transcribeBoloAudio({ data: smallAudio, format: "wav", durationMs: BOLO_MAX_DURATION_MS }, sie),
    ).resolves.toMatchObject({ transcript: "hello" });
  });

  it("rejects an unsupported format before any model call", async () => {
    const { sie, transcribe } = fakeSie("hello");
    await expect(transcribeBoloAudio({ data: smallAudio, format: "exe" }, sie)).rejects.toBeInstanceOf(
      BoloValidationError,
    );
    await expect(transcribeBoloAudio({ data: smallAudio, format: "text/plain" }, sie)).rejects.toBeInstanceOf(
      BoloValidationError,
    );
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("rejects an empty transcript with a plain message", async () => {
    const { sie } = fakeSie("   ");
    await expect(transcribeBoloAudio({ data: smallAudio, format: "wav" }, sie)).rejects.toEqual(
      new BoloValidationError("That recording was empty. Try speaking a little longer."),
    );
  });
});
