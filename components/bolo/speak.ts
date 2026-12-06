/**
 * Framework-free speech playback for Bolo answers.
 *
 * The browser's own speechSynthesis is used with no extra library. The
 * language is chosen from the answer text itself: Devanagari script reads
 * as Hindi (hi-IN); everything else, including Roman Hindi/Hinglish,
 * reads as English (en-IN). We never claim Hindi speech for Roman text.
 */

/** Devanagari block - the only script that selects hi-IN. */
const DEVANAGARI = /[\u0900-\u097F]/;

export function detectBoloLanguage(text: string): "hi-IN" | "en-IN" {
  return DEVANAGARI.test(text) ? "hi-IN" : "en-IN";
}

/**
 * Best voice for a language: exact match first (case-insensitive), then
 * the same language prefix (hi-IN -> hi*), then null. An English voice is
 * not substituted for Hindi - the utterance language carries the request.
 */
export function pickBoloVoice(voices: readonly SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  if (!lang || voices.length === 0) return null;
  const wanted = lang.toLowerCase();
  const exact = voices.find((voice) => voice.lang.toLowerCase() === wanted);
  if (exact) return exact;

  const prefix = wanted.split("-")[0] ?? "";
  if (prefix) {
    const byPrefix = voices.find((voice) => voice.lang.toLowerCase().startsWith(prefix));
    if (byPrefix) return byPrefix;
  }
  return null;
}

function globalSynth(): SpeechSynthesis | null {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  return synth ?? null;
}

function resolveSynth(synth?: SpeechSynthesis | null): SpeechSynthesis | null {
  return synth !== undefined ? synth : globalSynth();
}

export function boloSpeechSupported(synth?: SpeechSynthesis | null): boolean {
  const resolved = resolveSynth(synth);
  return resolved !== null && typeof resolved.speak === "function";
}

export interface SpeakBoloOptions {
  synth?: SpeechSynthesis | null;
  lang?: string;
  /** Called when playback ends or errors, so the UI can leave the speaking state. */
  onEnd?: () => void;
  /** Injectable for tests; defaults to the global SpeechSynthesisUtterance. */
  createUtterance?: (text: string) => SpeechSynthesisUtterance;
}

/**
 * Speak text aloud. Returns false when speech is unsupported, the text is
 * empty, or anything throws - the caller then shows the text to read.
 * Any speech already playing is cancelled first.
 */
export function speakBoloText(text: string, opts: SpeakBoloOptions = {}): boolean {
  if (!text.trim()) return false;

  const synth = resolveSynth(opts.synth);
  if (!synth || typeof synth.speak !== "function") return false;

  try {
    if (typeof synth.cancel === "function") synth.cancel();

    let utterance: SpeechSynthesisUtterance;
    if (opts.createUtterance) {
      utterance = opts.createUtterance(text);
    } else {
      const Impl = (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
      if (!Impl) return false;
      utterance = new Impl(text);
    }

    const lang = opts.lang && opts.lang.trim() ? opts.lang : detectBoloLanguage(text);
    let voices: readonly SpeechSynthesisVoice[] = [];
    try {
      voices = typeof synth.getVoices === "function" ? (synth.getVoices() ?? []) : [];
    } catch {
      voices = [];
    }
    const voice = pickBoloVoice(voices, lang);
    utterance.lang = voice?.lang ?? lang;
    if (voice) {
      try {
        utterance.voice = voice;
      } catch {
        // The language alone is enough; a voice that cannot be set is not fatal.
      }
    }
    utterance.rate = 1;
    if (opts.onEnd) {
      utterance.onend = opts.onEnd;
      utterance.onerror = opts.onEnd;
    }

    synth.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopBoloSpeech(synth?: SpeechSynthesis | null): void {
  try {
    const resolved = resolveSynth(synth);
    if (resolved && typeof resolved.cancel === "function") resolved.cancel();
  } catch {
    // Stopping speech must never throw into the UI.
  }
}
