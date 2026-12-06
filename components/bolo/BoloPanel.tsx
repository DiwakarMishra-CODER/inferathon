"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChatAnswer } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { Button } from "@/components/ui/Button";
import { BOLO_MAX_RECORDING_MS, BoloRecorder, BoloRecorderError } from "./recorder";
import { speakBoloText, stopBoloSpeech } from "./speak";

type BoloStatus =
  | { kind: "idle" }
  | { kind: "recording" }
  | { kind: "transcribing" }
  | { kind: "thinking" }
  | { kind: "speaking" }
  | { kind: "done" }
  | { kind: "error"; message: string };

const PERMISSION_MESSAGE =
  "Microphone access was blocked. Type your question below, or allow the microphone and try again.";
const UNSUPPORTED_MESSAGE = "Voice recording is not available in this browser. Type your question below instead.";
const EMPTY_MESSAGE = "That recording was empty. Hold the button and speak again, or type your question below.";
const TOO_LONG_MESSAGE = "That recording was too long. Keep it under 30 seconds, or type your question below.";

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function subscribeNoop(): () => void {
  return () => {};
}

function getSupportedSnapshot(): boolean {
  const devices = globalThis.navigator?.mediaDevices;
  return (
    !!devices &&
    typeof devices.getUserMedia === "function" &&
    typeof globalThis.MediaRecorder !== "undefined"
  );
}

function getServerSnapshotFalse(): boolean {
  return false;
}

function getClientSnapshotTrue(): boolean {
  return true;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read that recording."));
    reader.readAsDataURL(blob);
  });
}

/**
 * POST JSON like AskPanel does, with the server error text shown verbatim
 * when the server sent one. Network failures get the caller fallback.
 */
async function fetchJson(url: string, payload: unknown, fallback: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(fallback);
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const serverError = body && typeof body.error === "string" && body.error.trim() ? body.error : null;
    throw new Error(serverError ?? fallback);
  }
  if (!body) throw new Error(fallback);
  return body;
}

/**
 * Bolo - ask by speaking. Hold the button (or use the Start recording
 * toggle) to record, SIE Whisper writes the words down, the owner can fix
 * them, and the same code-backed answer as Ask is read aloud when the
 * browser can speak. Typing always works as a fallback.
 */
export function BoloPanel() {
  const [status, setStatus] = useState<BoloStatus>({ kind: "idle" });
  const hydrated = useSyncExternalStore(subscribeNoop, getClientSnapshotTrue, getServerSnapshotFalse);
  const supportedNow = useSyncExternalStore(subscribeNoop, getSupportedSnapshot, getServerSnapshotFalse);
  const supported: boolean | null = hydrated ? supportedNow : null;
  const [elapsedMs, setElapsedMs] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [typedQuestion, setTypedQuestion] = useState("");
  const [answer, setAnswer] = useState<ChatAnswer | null>(null);
  const [speechUnavailable, setSpeechUnavailable] = useState(false);

  const recorderRef = useRef<BoloRecorder | null>(null);
  const statusRef = useRef<BoloStatus>({ kind: "idle" });
  const recordingRef = useRef(false);
  const startingRef = useRef(false);
  const holdRef = useRef(false);
  const runRef = useRef(0);
  const speechRunRef = useRef(0);
  const startedAtRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopAndSendRef = useRef<() => Promise<void>>(async () => {});

  function setStatusBoth(next: BoloStatus) {
    statusRef.current = next;
    setStatus(next);
  }

  function clearTimer() {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }

  function getRecorder(): BoloRecorder {
    if (!recorderRef.current) recorderRef.current = new BoloRecorder();
    return recorderRef.current;
  }

  function handleSpeechEnd() {
    if (statusRef.current.kind === "speaking") setStatusBoth({ kind: "done" });
  }

  /**
   * Speaks an answer and moves to "speaking". The generation token stops a cancelled utterance's late
   * onend/onerror from flipping the panel to "done" while the new utterance is playing.
   */
  function speakAnswer(text: string) {
    const token = ++speechRunRef.current;
    const spoken = speakBoloText(text, {
      onEnd: () => {
        if (speechRunRef.current === token) handleSpeechEnd();
      },
    });
    if (spoken) {
      setStatusBoth({ kind: "speaking" });
      setSpeechUnavailable(false);
    } else {
      setStatusBoth({ kind: "done" });
      setSpeechUnavailable(true);
    }
  }

  async function startRecording(fromHold = false) {
    if (supported === false) return;
    if (recordingRef.current || startingRef.current) return;
    const kind = statusRef.current.kind;
    if (kind === "recording" || kind === "transcribing" || kind === "thinking") return;

    stopBoloSpeech();
    startingRef.current = true;
    const run = ++runRef.current;
    const recorder = getRecorder();
    try {
      await recorder.start();
      if (run !== runRef.current) {
        recorder.cancel();
        return;
      }
      // Released while the microphone was still opening: the pointer-up already ran stopAndSend (which
      // found nothing recording), so cancel now instead of recording after the user let go.
      if (fromHold && !holdRef.current) {
        recorder.cancel();
        setStatusBoth({ kind: "idle" });
        return;
      }
      recordingRef.current = true;
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      setSpeechUnavailable(false);
      setStatusBoth({ kind: "recording" });
      clearTimer();
      intervalRef.current = setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current;
        setElapsedMs(elapsed);
        if (elapsed >= BOLO_MAX_RECORDING_MS) {
          void stopAndSendRef.current();
        }
      }, 250);
    } catch (error) {
      if (run !== runRef.current) return;
      if (error instanceof BoloRecorderError && error.code === "already-recording") return;
      if (error instanceof BoloRecorderError && error.code === "not-recording") {
        setStatusBoth({ kind: "idle" });
      } else if (error instanceof BoloRecorderError && error.code === "permission-denied") {
        setStatusBoth({ kind: "error", message: PERMISSION_MESSAGE });
      } else if (error instanceof BoloRecorderError && error.code === "unsupported") {
        setStatusBoth({ kind: "error", message: UNSUPPORTED_MESSAGE });
      } else {
        setStatusBoth({ kind: "error", message: PERMISSION_MESSAGE });
      }
    } finally {
      startingRef.current = false;
    }
  }

  async function stopAndSend() {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    clearTimer();
    const run = runRef.current;
    setStatusBoth({ kind: "transcribing" });

    let recording;
    try {
      recording = await getRecorder().stop();
    } catch (error) {
      if (run !== runRef.current) return;
      setElapsedMs(0);
      if (error instanceof BoloRecorderError && error.code === "empty") {
        setStatusBoth({ kind: "error", message: EMPTY_MESSAGE });
      } else if (error instanceof BoloRecorderError && error.code === "too-long") {
        setStatusBoth({ kind: "error", message: TOO_LONG_MESSAGE });
      } else if (error instanceof BoloRecorderError && error.code === "not-recording") {
        setStatusBoth({ kind: "idle" });
      } else if (error instanceof Error) {
        setStatusBoth({ kind: "error", message: error.message });
      } else {
        setStatusBoth({ kind: "error", message: EMPTY_MESSAGE });
      }
      return;
    }
    if (run !== runRef.current) return;
    setElapsedMs(0);
    if (!recording.format) {
      setStatusBoth({ kind: "error", message: UNSUPPORTED_MESSAGE });
      return;
    }

    let dataUrl: string;
    try {
      dataUrl = await blobToDataUrl(recording.blob);
    } catch {
      if (run !== runRef.current) return;
      setStatusBoth({ kind: "error", message: "Could not read that recording. Type your question below." });
      return;
    }
    if (run !== runRef.current) return;

    try {
      const body = await fetchJson(
        "/api/bolo/transcribe",
        {
          audio: dataUrl,
          audioName: `bolo.${recording.format}`,
          durationMs: recording.durationMs,
        },
        "Transcription is not available just now. Type your question below.",
      );
      if (run !== runRef.current) return;
      const heard = typeof body.transcript === "string" ? body.transcript : "";
      if (!heard.trim()) {
        setTranscript("");
        setStatusBoth({
          kind: "error",
          message: "Bolo could not hear any words in that recording. Try again in a quieter spot, or type your question below.",
        });
        return;
      }
      setTranscript(heard);
      await askWithText(heard);
    } catch (error) {
      if (run !== runRef.current) return;
      setStatusBoth({
        kind: "error",
        message: error instanceof Error ? error.message : "Transcription is not available just now. Type your question below.",
      });
    }
  }

  useEffect(() => {
    stopAndSendRef.current = stopAndSend;
  });

  async function askWithText(text: string): Promise<boolean> {
    const question = text.trim();
    if (!question) {
      setStatusBoth({ kind: "error", message: "Write a question first - speak it, or type it below." });
      return false;
    }
    if (statusRef.current.kind === "thinking" || statusRef.current.kind === "recording") return false;

    stopBoloSpeech();
    setSpeechUnavailable(false);
    setStatusBoth({ kind: "thinking" });
    const run = runRef.current;
    try {
      const body = await fetchJson(
        "/api/bolo",
        { question },
        "Could not get an answer just now. Type your question below and try again.",
      );
      if (run !== runRef.current) return false;
      const nextAnswer = body.answer as ChatAnswer | undefined;
      if (!nextAnswer || typeof nextAnswer.answer !== "string") {
        throw new Error("Could not get an answer just now. Type your question below and try again.");
      }
      setAnswer(nextAnswer);
      speakAnswer(nextAnswer.answer);
      return true;
    } catch (error) {
      if (run !== runRef.current) return false;
      setStatusBoth({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not get an answer just now. Type your question below and try again.",
      });
      return false;
    }
  }

  function cancelRecording() {
    runRef.current += 1;
    recordingRef.current = false;
    startingRef.current = false;
    holdRef.current = false;
    clearTimer();
    setElapsedMs(0);
    recorderRef.current?.cancel();
    setStatusBoth({ kind: "idle" });
  }

  function toggleRecording() {
    if (startingRef.current) {
      // Second click while the microphone is still opening: cancel that pending start.
      runRef.current += 1;
      return;
    }
    if (recordingRef.current) {
      void stopAndSend();
    } else {
      void startRecording();
    }
  }

  function playAnswer() {
    if (!answer) return;
    speakAnswer(answer.answer);
  }

  function stopSpeaking() {
    speechRunRef.current += 1;
    stopBoloSpeech();
    if (statusRef.current.kind === "speaking") setStatusBoth({ kind: "done" });
  }

  /** Pointer released (up, cancel or leave). If a start is still pending, invalidate it so it cancels on arrival. */
  function releaseHold() {
    if (!holdRef.current) return;
    holdRef.current = false;
    if (startingRef.current) runRef.current += 1;
    void stopAndSend();
  }

  useEffect(() => {
    return () => {
      runRef.current += 1;
      recordingRef.current = false;
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
      recorderRef.current?.dispose();
      recorderRef.current = null;
      stopBoloSpeech();
    };
  }, []);

  // Warm the browser's voice list once: Chrome loads voices asynchronously, so asking on first speak
  // can miss the Hindi voice even when lang is set correctly.
  useEffect(() => {
    const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
    if (!synth) return;
    const warm = () => {
      try {
        synth.getVoices();
      } catch {
        // Warming is a help, not a requirement.
      }
    };
    warm();
    synth.addEventListener?.("voiceschanged", warm);
    return () => synth.removeEventListener?.("voiceschanged", warm);
  }, []);

  const isRecording = status.kind === "recording";
  const isBusy = status.kind === "transcribing" || status.kind === "thinking";
  const micDisabled = supported !== true || isBusy;
  const maxLabel = formatElapsed(BOLO_MAX_RECORDING_MS);

  return (
    <section aria-label="Bolo - ask by speaking" className="space-y-4 rounded-card bg-surface p-5 lg:p-6">
      <div>
        <h2 className="text-[17px] font-semibold text-ink">Ask by speaking</h2>
        <p className="mt-1 text-[15px] leading-6 text-ink-muted">
          Hold the button and speak in Hindi, Hinglish or English. Bolo writes down what it hears, shows you the words to check, then answers from your forecast.
        </p>
      </div>

      {supported === false ? (
        <p className="rounded-card bg-paper p-4 text-[15px] leading-6 text-ink ring-1 ring-line">
          Voice recording is not available in this browser. Type your question below - it works the same way.
        </p>
      ) : null}

      {isRecording ? (
        <p role="status" className="flex items-center gap-2 text-[15px] text-ink">
          <span aria-hidden className="inline-block size-2 shrink-0 animate-pulse rounded-full bg-red" />
          Recording - {formatElapsed(elapsedMs)} of {maxLabel} - release to send
        </p>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          variant="primary"
          className="min-h-12 flex-1 touch-none select-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          disabled={micDisabled}
          aria-pressed={isRecording}
          aria-label={isRecording ? "Recording. Release to send" : "Hold to speak"}
          onPointerDown={(e) => {
            e.preventDefault();
            holdRef.current = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Pointer capture is a help, not a requirement.
            }
            void startRecording(true);
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            releaseHold();
          }}
          onPointerCancel={releaseHold}
          onPointerLeave={releaseHold}
          onContextMenu={(e) => e.preventDefault()}
        >
          {isRecording ? "Recording - release to send" : "Hold to speak"}
        </Button>
        <Button
          variant="secondary"
          className="min-h-12 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          disabled={micDisabled}
          aria-pressed={isRecording}
          onClick={toggleRecording}
        >
          {isRecording ? "Stop recording" : "Start recording"}
        </Button>
        {isRecording ? (
          <Button
            variant="secondary"
            className="min-h-12 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
            onClick={cancelRecording}
          >
            Cancel recording
          </Button>
        ) : null}
      </div>
      <p className="text-[13px] leading-5 text-ink-muted">
        On a keyboard, use Start recording and Stop recording - holding the button is never required.
      </p>

      <div aria-live="polite" className="space-y-3">
        {status.kind === "transcribing" ? (
          <p role="status" className="text-[15px] text-ink">
            Writing down what you said...
          </p>
        ) : null}
        {status.kind === "thinking" ? (
          <p role="status" className="text-[15px] text-ink">
            Working out the answer from your forecast...
          </p>
        ) : null}
        {status.kind === "speaking" ? (
          <p role="status" className="text-[15px] text-ink-muted">
            Speaking the answer...
          </p>
        ) : null}
        {status.kind === "error" ? (
          <p role="alert" className="flex items-start gap-2 rounded-card bg-paper p-4 text-[15px] leading-6 text-ink ring-1 ring-line">
            <span aria-hidden className="mt-2 inline-block size-2 shrink-0 rounded-full bg-red" />
            {status.message}
          </p>
        ) : null}
      </div>

      {transcript ? (
        <div className="space-y-2">
          <label htmlFor="bolo-transcript" className="block text-[14px] font-medium text-ink">
            What Bolo heard - you can fix it
          </label>
          <textarea
            id="bolo-transcript"
            value={transcript}
            maxLength={1000}
            rows={2}
            onChange={(e) => setTranscript(e.target.value)}
            className="w-full rounded-control bg-paper px-4 py-3 text-[16px] text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted focus:ring-2 focus:ring-brand focus:outline-none"
          />
          <Button
            variant="secondary"
            className="min-h-11 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
            disabled={isBusy || !transcript.trim()}
            onClick={() => void askWithText(transcript)}
          >
            Ask with this text
          </Button>
        </div>
      ) : null}

      {answer ? (
        <section aria-label="Bolo answer" className="rounded-card bg-paper p-5 ring-1 ring-line lg:p-6">
          <p className="text-[14px] text-ink-muted">You asked: {answer.question}</p>
          <p className="mt-3 max-w-[36ch] font-serif text-[1.6rem] leading-[1.2] text-ink lg:text-[1.9rem]">{answer.answer}</p>
          {answer.facts.length > 0 ? (
            <dl className="mt-5 divide-y divide-line border-t border-line">
              {answer.facts.map((fact, i) => (
                <div key={`${fact.label}-${i}`} className="flex items-baseline justify-between gap-4 py-2.5 text-[15px]">
                  <dt className="text-ink-muted">{fact.label}</dt>
                  <dd className="font-semibold whitespace-nowrap text-ink tabular">
                    {fact.cents !== null ? formatRupees(fact.cents) : fact.date ? formatDay(fact.date) : ""}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          <p className="mt-3 text-[13px] text-ink-muted">
            {answer.source === "ai"
              ? "Written for you from your forecast, and checked: every number comes from your store's data."
              : "Worked out from your forecast. Every number comes from your store's data."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              className="min-h-11 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
              disabled={status.kind === "speaking"}
              onClick={playAnswer}
            >
              Play answer
            </Button>
            <Button
              variant="secondary"
              className="min-h-11 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
              onClick={playAnswer}
            >
              Replay
            </Button>
            {status.kind === "speaking" ? (
              <Button
                variant="secondary"
                className="min-h-11 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
                onClick={stopSpeaking}
              >
                Stop
              </Button>
            ) : null}
          </div>
          {speechUnavailable ? (
            <p className="mt-3 text-[14px] leading-6 text-ink-muted">
              Tap Play to hear the answer. Speech playback is not available in this browser, so the answer is written above.
            </p>
          ) : null}
        </section>
      ) : null}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          const question = typedQuestion;
          void askWithText(question).then((ok) => {
            if (ok) setTypedQuestion("");
          });
        }}
      >
        <label htmlFor="bolo-typed-input" className="sr-only">
          Type your question
        </label>
        <input
          id="bolo-typed-input"
          value={typedQuestion}
          maxLength={300}
          onChange={(e) => setTypedQuestion(e.target.value)}
          placeholder="Type your question here"
          className="min-h-12 flex-1 rounded-control bg-paper px-4 text-[16px] text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted focus:ring-2 focus:ring-brand focus:outline-none"
        />
        <Button
          type="submit"
          className="min-h-12 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          disabled={isBusy || status.kind === "recording" || !typedQuestion.trim()}
        >
          Ask
        </Button>
      </form>
      <p className="text-[13px] leading-5 text-ink-muted">Prefer to type? The typed question goes to the same answer.</p>
    </section>
  );
}
