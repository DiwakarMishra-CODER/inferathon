import { describe, expect, it, vi } from "vitest";
import {
  BOLO_MIME_CANDIDATES,
  BoloRecorder,
  BoloRecorderError,
  formatForMimeType,
  pickRecordingMimeType,
} from "./recorder";

describe("pickRecordingMimeType", () => {
  it("picks the first supported candidate in order", () => {
    expect(pickRecordingMimeType(() => true)).toBe(BOLO_MIME_CANDIDATES[0]);
    expect(pickRecordingMimeType((m) => m === "audio/webm")).toBe("audio/webm");
    expect(pickRecordingMimeType((m) => m === "audio/ogg")).toBe("audio/ogg");
  });

  it("returns null when no candidate is supported", () => {
    expect(pickRecordingMimeType(() => false)).toBeNull();
  });
});

describe("formatForMimeType", () => {
  it("maps known mime types, ignoring codec parameters", () => {
    expect(formatForMimeType("audio/webm;codecs=opus")).toBe("webm");
    expect(formatForMimeType("audio/webm")).toBe("webm");
    expect(formatForMimeType("audio/mp4")).toBe("m4a");
    expect(formatForMimeType("audio/mp4;codecs=mp4a.40.2")).toBe("m4a");
    expect(formatForMimeType("audio/ogg;codecs=opus")).toBe("ogg");
    expect(formatForMimeType("audio/ogg")).toBe("ogg");
    expect(formatForMimeType("audio/opus")).toBe("ogg");
    expect(formatForMimeType("audio/wav")).toBe("wav");
    expect(formatForMimeType("audio/x-wav")).toBe("wav");
    expect(formatForMimeType("audio/mpeg")).toBe("mp3");
    expect(formatForMimeType("audio/aac")).toBe("aac");
    expect(formatForMimeType("audio/flac")).toBe("flac");
  });

  it("returns empty string for unknown types", () => {
    expect(formatForMimeType("audio/amr")).toBe("");
    expect(formatForMimeType("video/webm")).toBe("");
    expect(formatForMimeType("")).toBe("");
  });
});

interface HarnessOptions {
  supported?: (m: string) => boolean;
  chunk?: string | null;
  getUserMediaError?: Error;
}

function makeHarness(options: HarnessOptions = {}) {
  const chunk = options.chunk === undefined ? "hello" : options.chunk;
  const supported = options.supported ?? (() => true);
  let nowMs = 1000;
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  const instances: FakeRecorder[] = [];
  const constraintsSeen: MediaStreamConstraints[] = [];

  class FakeRecorder {
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    state = "inactive";
    mimeType = "";

    constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
      this.mimeType = opts?.mimeType ?? "";
      instances.push(this);
    }

    start() {
      this.state = "recording";
    }

    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      if (chunk !== null) {
        this.ondataavailable?.({ data: new Blob([chunk]) });
      }
      this.onstop?.();
    }
  }

  async function getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
    constraintsSeen.push(constraints);
    if (options.getUserMediaError) throw options.getUserMediaError;
    return stream;
  }

  const recorder = new BoloRecorder({
    getUserMedia,
    isTypeSupported: supported,
    now: () => nowMs,
    MediaRecorderImpl: FakeRecorder as unknown as typeof MediaRecorder,
  });

  return {
    recorder,
    tracks,
    instances,
    constraintsSeen,
    advance(ms: number) {
      nowMs += ms;
    },
  };
}

function namedError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

describe("BoloRecorder", () => {
  it("start then stop returns blob, mime, format and duration, and stops every track", async () => {
    const h = makeHarness();
    await h.recorder.start();
    expect(h.recorder.recording).toBe(true);
    expect(h.constraintsSeen).toEqual([{ audio: true }]);
    expect(h.instances[0]?.mimeType).toBe("audio/webm;codecs=opus");

    h.advance(2500);
    const recording = await h.recorder.stop();

    expect(recording.mimeType).toBe("audio/webm;codecs=opus");
    expect(recording.format).toBe("webm");
    expect(recording.durationMs).toBe(2500);
    expect(await recording.blob.text()).toBe("hello");
    expect(h.recorder.recording).toBe(false);
    for (const track of h.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("rejects with permission-denied when the microphone is blocked", async () => {
    const h = makeHarness({ getUserMediaError: namedError("NotAllowedError") });
    await expect(h.recorder.start()).rejects.toBeInstanceOf(BoloRecorderError);
    await expect(h.recorder.start()).rejects.toMatchObject({ code: "permission-denied" });
    expect(h.recorder.recording).toBe(false);
  });

  it("maps a missing microphone to unsupported", async () => {
    const h = makeHarness({ getUserMediaError: namedError("NotFoundError") });
    await expect(h.recorder.start()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("rejects with unsupported when no mime type is supported, without opening the microphone", async () => {
    const h = makeHarness({ supported: () => false });
    await expect(h.recorder.start()).rejects.toMatchObject({ code: "unsupported" });
    expect(h.constraintsSeen).toEqual([]);
  });

  it("rejects with empty for a zero-size recording and still stops tracks", async () => {
    const h = makeHarness({ chunk: null });
    await h.recorder.start();
    h.advance(500);
    await expect(h.recorder.stop()).rejects.toMatchObject({ code: "empty" });
    for (const track of h.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("rejects with too-long past the maximum duration and still stops tracks", async () => {
    const h = makeHarness();
    await h.recorder.start();
    h.advance(31_000);
    await expect(h.recorder.stop()).rejects.toMatchObject({ code: "too-long" });
    for (const track of h.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(h.recorder.recording).toBe(false);
  });

  it("rejects a second start with already-recording", async () => {
    const h = makeHarness();
    await h.recorder.start();
    await expect(h.recorder.start()).rejects.toMatchObject({ code: "already-recording" });
    h.recorder.cancel();
  });

  it("rejects stop when idle with not-recording", async () => {
    const h = makeHarness();
    await expect(h.recorder.stop()).rejects.toMatchObject({ code: "not-recording" });
  });

  it("cancel discards the recording, stops tracks, and is safe when idle", async () => {
    const h = makeHarness();
    h.recorder.cancel();
    await h.recorder.start();
    h.advance(800);
    h.recorder.cancel();
    expect(h.recorder.recording).toBe(false);
    for (const track of h.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    await expect(h.recorder.stop()).rejects.toMatchObject({ code: "not-recording" });
  });

  it("dispose is safe when idle", () => {
    const h = makeHarness();
    expect(() => h.recorder.dispose()).not.toThrow();
  });

  it("cancel during a pending start stops the late microphone stream and never records", async () => {
    const tracks = [{ stop: vi.fn() }];
    const stream = { getTracks: () => tracks } as unknown as MediaStream;
    let resolveStream: (s: MediaStream) => void = () => {};
    const pending = new Promise<MediaStream>((resolve) => {
      resolveStream = resolve;
    });
    class FakeRecorder {
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      state = "inactive";
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    const recorder = new BoloRecorder({
      getUserMedia: () => pending,
      isTypeSupported: () => true,
      MediaRecorderImpl: FakeRecorder as unknown as typeof MediaRecorder,
    });
    const started = recorder.start();
    recorder.cancel();
    resolveStream(stream);
    await expect(started).rejects.toMatchObject({ code: "not-recording" });
    expect(tracks[0]?.stop).toHaveBeenCalledTimes(1);
    expect(recorder.recording).toBe(false);
  });
});
