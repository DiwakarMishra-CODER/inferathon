/**
 * Framework-free hold-to-speak recorder for Bolo.
 *
 * Browser globals are read through globalThis and every dependency can be
 * injected, so the pure logic is unit-testable in a plain node environment.
 * No recording is kept by this module: the caller takes the Blob from stop().
 */

export const BOLO_MAX_RECORDING_MS = 30_000;

export const BOLO_MIME_CANDIDATES: readonly string[] = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/wav",
];

/** First candidate the browser can record, or null when none is supported. */
export function pickRecordingMimeType(isSupported: (m: string) => boolean): string | null {
  for (const candidate of BOLO_MIME_CANDIDATES) {
    if (isSupported(candidate)) return candidate;
  }
  return null;
}

/**
 * File extension for a recording mime type. Codec parameters are ignored.
 * Empty string means the format is unknown or unsupported - callers must
 * handle it rather than inventing a file name.
 */
export function formatForMimeType(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!base.startsWith("audio/")) return "";
  const subtype = base.split("/")[1] ?? "";
  switch (subtype) {
    case "webm":
      return "webm";
    case "mp4":
    case "m4a":
    case "x-m4a":
      return "m4a";
    case "ogg":
    case "opus":
      return "ogg";
    case "wav":
    case "x-wav":
    case "wave":
      return "wav";
    case "mpeg":
    case "mp3":
      return "mp3";
    case "aac":
      return "aac";
    case "flac":
      return "flac";
    default:
      return "";
  }
}

export type BoloRecorderErrorCode =
  | "permission-denied"
  | "unsupported"
  | "empty"
  | "too-long"
  | "already-recording"
  | "not-recording";

const DEFAULT_MESSAGES: Record<BoloRecorderErrorCode, string> = {
  "permission-denied": "Microphone access was blocked. Type your question below, or allow the microphone and try again.",
  unsupported: "Recording is not supported in this browser. Type your question below instead.",
  empty: "That recording was empty. Hold the button and speak again, or type your question below.",
  "too-long": "That recording was too long. Keep it under 30 seconds, or type your question below.",
  "already-recording": "A recording is already in progress.",
  "not-recording": "No recording is in progress.",
};

export class BoloRecorderError extends Error {
  readonly code: BoloRecorderErrorCode;

  constructor(code: BoloRecorderErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "BoloRecorderError";
    this.code = code;
  }
}

export interface BoloRecording {
  blob: Blob;
  mimeType: string;
  format: string;
  durationMs: number;
}

export interface BoloRecorderDeps {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  isTypeSupported?: (m: string) => boolean;
  now?: () => number;
  MediaRecorderImpl?: typeof MediaRecorder;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

function stopTracks(stream: MediaStream | null): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // One stubborn track must not stop the others from being stopped.
      }
    });
  } catch {
    // A stream that can no longer list its tracks needs no further cleanup.
  }
}

export class BoloRecorder {
  private readonly deps: BoloRecorderDeps;
  private stream: MediaStream | null = null;
  private recorderImpl: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAtMs = 0;
  private mimeType = "";
  private isRecording = false;
  /** Bumped by cancel()/dispose() and each start(): a start still awaiting the microphone checks it on arrival. */
  private generation = 0;

  constructor(deps: BoloRecorderDeps = {}) {
    this.deps = deps;
  }

  get recording(): boolean {
    return this.isRecording;
  }

  private resolveGetUserMedia(): BoloRecorderDeps["getUserMedia"] {
    if (this.deps.getUserMedia) return this.deps.getUserMedia;
    const mediaDevices = (globalThis as { navigator?: Navigator }).navigator?.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") return undefined;
    return (constraints) => mediaDevices.getUserMedia(constraints);
  }

  private resolveMediaRecorder(): typeof MediaRecorder | undefined {
    if (this.deps.MediaRecorderImpl) return this.deps.MediaRecorderImpl;
    return (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
  }

  private resolveIsTypeSupported(): (m: string) => boolean {
    if (this.deps.isTypeSupported) return this.deps.isTypeSupported;
    const Impl = this.resolveMediaRecorder();
    return (m: string) => {
      try {
        return typeof Impl?.isTypeSupported === "function" ? Impl.isTypeSupported(m) : false;
      } catch {
        return false;
      }
    };
  }

  private resolveNow(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  async start(): Promise<void> {
    if (this.isRecording) {
      throw new BoloRecorderError("already-recording");
    }

    const MediaRecorderImpl = this.resolveMediaRecorder();
    const getUserMedia = this.resolveGetUserMedia();
    const mimeType = pickRecordingMimeType(this.resolveIsTypeSupported());
    if (!MediaRecorderImpl || !getUserMedia || !mimeType) {
      throw new BoloRecorderError("unsupported");
    }

    const generation = ++this.generation;
    let stream: MediaStream;
    try {
      stream = await getUserMedia({ audio: true });
    } catch (error) {
      const name = errorName(error);
      if (name === "NotFoundError" || name === "NotReadableError" || name === "OverconstrainedError") {
        throw new BoloRecorderError(
          "unsupported",
          "No microphone is available in this browser. Type your question below instead.",
        );
      }
      // NotAllowedError and anything else: the microphone could not be opened.
      throw new BoloRecorderError("permission-denied");
    }
    // Cancelled (or superseded) while the microphone was opening: stop the late stream and record nothing,
    // so a released button or an unmounted panel never leaves the microphone live.
    if (generation !== this.generation) {
      stopTracks(stream);
      throw new BoloRecorderError("not-recording");
    }

    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorderImpl(stream, { mimeType });
    } catch {
      stopTracks(stream);
      throw new BoloRecorderError("unsupported");
    }

    this.stream = stream;
    this.recorderImpl = recorder;
    this.chunks = chunks;
    this.mimeType = mimeType;
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    try {
      this.startedAtMs = this.resolveNow();
      recorder.start();
    } catch {
      this.resetFields();
      stopTracks(stream);
      throw new BoloRecorderError("unsupported");
    }
    this.isRecording = true;
  }

  stop(): Promise<BoloRecording> {
    if (!this.isRecording || !this.recorderImpl || !this.stream) {
      return Promise.reject(new BoloRecorderError("not-recording"));
    }

    const stream = this.stream;
    const recorder = this.recorderImpl;
    const chunks = this.chunks;
    const mimeType = this.mimeType;
    const startedAtMs = this.startedAtMs;
    this.isRecording = false;

    return new Promise<BoloRecording>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        stopTracks(stream);
        this.resetFields();
        const durationMs = Math.max(0, this.deps.now ? this.deps.now() - startedAtMs : Date.now() - startedAtMs);
        if (durationMs > BOLO_MAX_RECORDING_MS) {
          reject(new BoloRecorderError("too-long"));
          return;
        }
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size === 0) {
          reject(new BoloRecorderError("empty"));
          return;
        }
        resolve({ blob, mimeType, format: formatForMimeType(mimeType), durationMs });
      };

      recorder.onstop = finish;
      // A recorder error (or a browser that never fires onstop) must not strand the caller in "transcribing".
      (recorder as MediaRecorder & { onerror: ((event: unknown) => void) | null }).onerror = () => finish();
      timer = setTimeout(finish, 3_000);
      try {
        recorder.stop();
      } catch {
        // If the recorder refuses to stop, finish with what we have and
        // still make sure every track is stopped.
        finish();
      }
    });
  }

  cancel(): void {
    this.generation += 1;
    const stream = this.stream;
    const recorder = this.recorderImpl;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
    }
    this.resetFields();
    this.isRecording = false;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Tracks are stopped below regardless.
      }
    }
    stopTracks(stream);
  }

  dispose(): void {
    this.cancel();
  }

  private resetFields(): void {
    this.stream = null;
    this.recorderImpl = null;
    this.chunks = [];
    this.mimeType = "";
    this.startedAtMs = 0;
  }
}
