import { expect, test, type Page } from "@playwright/test";

/**
 * Bolo (B8) browser verification. The browser media APIs are mocked before
 * navigation, matching how the code actually uses them:
 * - recorder.ts: navigator.mediaDevices.getUserMedia({ audio: true }),
 *   MediaRecorder.isTypeSupported(candidate), and the ondataavailable /
 *   onstop handler properties (assigned in recorder.start/stop).
 * - speak.ts: global SpeechSynthesisUtterance, speechSynthesis.getVoices /
 *   speak(utterance) / cancel(); the utterance's onend handler is the panel's
 *   speech-end callback.
 * The transcribe and answer routes are intercepted, so no live SIE/Gemini
 * call is made; the amount and date in the mocked answer are asserted exactly.
 */

const TRANSCRIPT = "Shubh Vivah ne kitna payment promise kiya tha?";
const ANSWER = "Shubh Vivah Caterers owes ₹48,000, due Tue 1 Dec.";

type CapturedBody = Record<string, unknown>;

async function installBoloBrowserMocks(page: Page, options: { denyMic?: boolean } = {}): Promise<void> {
  await page.addInitScript(
    (opts: { denyMic: boolean }) => {
      type MockWindow = Window & { __boloSpoken: string[] };

      class MockMediaRecorder {
        static isTypeSupported(mime: string): boolean {
          return mime.includes("webm");
        }

        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        state = "inactive";
        mimeType: string;
        stream: unknown;

        constructor(stream: unknown, recorderOpts?: { mimeType?: string }) {
          this.stream = stream;
          this.mimeType = recorderOpts?.mimeType ?? "";
        }

        start(): void {
          this.state = "recording";
        }

        stop(): void {
          if (this.state === "inactive") return;
          this.state = "inactive";
          this.ondataavailable?.({ data: new Blob(["fake-audio"], { type: this.mimeType }) });
          this.onstop?.();
        }
      }

      class MockUtterance {
        text: string;
        lang = "";
        rate = 0;
        voice: unknown = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;

        constructor(text: string) {
          this.text = text;
        }
      }

      const w = window as unknown as MockWindow & Record<string, unknown>;
      w.__boloSpoken = [];

      const voices = [
        { lang: "hi-IN", name: "Mock Hindi", voiceURI: "mock-hi", default: false, localService: true },
        { lang: "en-IN", name: "Mock English", voiceURI: "mock-en", default: false, localService: true },
      ];
      const speechSynthesis = {
        getVoices: () => voices,
        speak: (utterance: MockUtterance) => {
          w.__boloSpoken.push(utterance.text);
          utterance.onend?.();
        },
        cancel: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };

      const getUserMedia = opts.denyMic
        ? async (): Promise<never> => {
            throw new DOMException("Permission denied", "NotAllowedError");
          }
        : async () => ({ getTracks: () => [{ stop: () => undefined }] });

      // defineProperty, not assignment: Chromium exposes mediaDevices (and
      // speechSynthesis) through read-only getters, so plain assignment
      // silently leaves the real (denied) APIs in place.
      Object.defineProperty(window, "MediaRecorder", { value: MockMediaRecorder, configurable: true, writable: true });
      Object.defineProperty(window, "SpeechSynthesisUtterance", { value: MockUtterance, configurable: true, writable: true });
      Object.defineProperty(window, "speechSynthesis", { value: speechSynthesis, configurable: true, writable: true });
      Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true, writable: true });
    },
    { denyMic: options.denyMic ?? false },
  );
}

/** The Bolo section on /ask (aria-label "Bolo - ask by speaking" in BoloPanel.tsx). */
function bolo(page: Page) {
  return page.getByRole("region", { name: "Bolo - ask by speaking" });
}

async function spokenTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __boloSpoken?: string[] };
    return [...(w.__boloSpoken ?? [])];
  });
}

function mockAnswerBody() {
  return {
    answer: {
      question: TRANSCRIPT,
      answer: ANSWER,
      facts: [{ label: "Shubh Vivah Caterers owes", cents: 4800000, date: "2026-12-01" }],
      toolsUsed: ["boloOwed"],
      source: "fallback",
    },
  };
}

async function gotoAsk(page: Page): Promise<void> {
  const response = await page.goto("/ask");
  expect(response?.status()).toBe(200);
  await expect(bolo(page).getByRole("heading", { name: "Ask by speaking" })).toBeVisible({ timeout: 60000 });
}

async function askTyped(page: Page): Promise<void> {
  const panel = bolo(page);
  await panel.getByLabel("Type your question", { exact: true }).fill(TRANSCRIPT);
  await panel.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(panel.getByText(ANSWER)).toBeVisible({ timeout: 20000 });
}

test("Bolo happy path: hold to speak, transcript, answer spoken aloud, Stop and Play work", async ({ page }) => {
  await installBoloBrowserMocks(page);

  let transcribeBody: CapturedBody | null = null;
  await page.route("**/api/bolo/transcribe", async (route) => {
    transcribeBody = route.request().postDataJSON() as CapturedBody;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        transcript: TRANSCRIPT,
        info: { model: "openai/whisper-large-v3-turbo", ms: 12, credits: null },
      }),
    });
  });
  await page.route("**/api/bolo", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAnswerBody()) });
  });

  await gotoAsk(page);
  const panel = bolo(page);

  // Hold-to-speak (pointer, as BoloPanel implements it): down starts, up sends.
  const holdButton = panel.getByRole("button", { name: "Hold to speak", exact: true });
  await holdButton.scrollIntoViewIfNeeded();
  const box = await holdButton.boundingBox();
  expect(box, "hold-to-speak button should have a bounding box").not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await expect(panel.getByRole("button", { name: "Recording. Release to send" })).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(300);
  await page.mouse.up();

  // The mocked transcription lands in the editable transcript field.
  const transcriptBox = panel.getByLabel("What Bolo heard - you can fix it");
  await expect(transcriptBox).toHaveValue(TRANSCRIPT, { timeout: 20000 });

  // The panel sent a real-looking audio data URL with a measured duration.
  expect(transcribeBody).not.toBeNull();
  expect(typeof transcribeBody!.audio).toBe("string");
  expect((transcribeBody!.audio as string).startsWith("data:audio/")).toBe(true);
  expect(typeof transcribeBody!.durationMs).toBe("number");
  expect(transcribeBody!.durationMs as number).toBeGreaterThanOrEqual(0);

  // Ask with the (possibly corrected) heard text, then check the exact answer.
  await panel.getByRole("button", { name: "Ask with this text" }).click();
  await expect(panel.getByText(ANSWER)).toBeVisible({ timeout: 20000 });
  await expect(panel.getByText("₹48,000", { exact: true })).toBeVisible({ timeout: 20000 });

  // Auto-speech: the mocked speechSynthesis recorded the exact answer text.
  await expect
    .poll(async () => spokenTexts(page), { timeout: 10000 })
    .toEqual(expect.arrayContaining([ANSWER]));

  // Stop speech (visible while speaking), then Play speaks it again.
  const stopButton = panel.getByRole("button", { name: "Stop", exact: true });
  await expect(stopButton).toBeVisible({ timeout: 10000 });
  const spokenBeforeStop = (await spokenTexts(page)).length;
  await stopButton.click();
  await expect(stopButton).toBeHidden({ timeout: 10000 });

  await panel.getByRole("button", { name: "Play answer" }).click();
  await expect.poll(async () => (await spokenTexts(page)).length, { timeout: 10000 }).toBeGreaterThan(spokenBeforeStop);
});

test("Bolo typed fallback answers without recording", async ({ page }) => {
  await installBoloBrowserMocks(page);
  await page.route("**/api/bolo/transcribe", async (route) => {
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "must not be called" }) });
  });
  await page.route("**/api/bolo", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAnswerBody()) });
  });

  await gotoAsk(page);
  await askTyped(page);
});

test("Bolo permission denied shows a plain microphone error and typing still works", async ({ page }) => {
  await installBoloBrowserMocks(page, { denyMic: true });
  await page.route("**/api/bolo", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAnswerBody()) });
  });

  await gotoAsk(page);
  const panel = bolo(page);

  await panel.getByRole("button", { name: "Start recording" }).click();
  await expect(panel.getByRole("alert")).toContainText(/microphone/i, { timeout: 10000 });

  // Typing remains usable after the refusal.
  await askTyped(page);
});

test("Bolo transcribe failure shows the server error and claims no transcript or answer", async ({ page }) => {
  await installBoloBrowserMocks(page);

  const serverError = "Voice reading is not set up yet: the speech model key is missing. Type your question below instead.";
  let boloBody: CapturedBody | null = null;
  await page.route("**/api/bolo/transcribe", async (route) => {
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: serverError }) });
  });
  await page.route("**/api/bolo", async (route) => {
    boloBody = route.request().postDataJSON() as CapturedBody;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockAnswerBody()) });
  });

  await gotoAsk(page);
  const panel = bolo(page);

  await panel.getByRole("button", { name: "Start recording" }).click();
  await expect(panel.getByRole("button", { name: "Stop recording" })).toBeVisible({ timeout: 10000 });
  await panel.getByRole("button", { name: "Stop recording" }).click();

  await expect(panel.getByRole("alert")).toContainText("not set up", { timeout: 20000 });
  await expect(panel.getByRole("alert")).toContainText(serverError);
  // Honesty: no invented transcript, and the answer route was never called.
  await expect(panel.getByLabel("What Bolo heard - you can fix it")).toBeHidden();
  await expect(panel.getByText(ANSWER)).toBeHidden();
  expect(boloBody).toBeNull();
});
