import { describe, expect, it, vi } from "vitest";
import { boloSpeechSupported, detectBoloLanguage, pickBoloVoice, speakBoloText, stopBoloSpeech } from "./speak";

function voice(lang: string): SpeechSynthesisVoice {
  return { lang } as SpeechSynthesisVoice;
}

class FakeUtterance {
  lang = "";
  rate = 0;
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly text: string) {}
}

function makeSynth(voices: readonly SpeechSynthesisVoice[] = []) {
  return {
    cancel: vi.fn(),
    speak: vi.fn(),
    getVoices: vi.fn(() => [...voices]),
  };
}

function makeUtteranceFactory() {
  return vi.fn(
    (text: string) => new FakeUtterance(text) as unknown as SpeechSynthesisUtterance,
  );
}

function lastUtterance(factory: ReturnType<typeof makeUtteranceFactory>): FakeUtterance {
  return factory.mock.results[0]?.value as unknown as FakeUtterance;
}

describe("detectBoloLanguage", () => {
  it("selects hi-IN only for Devanagari script", () => {
    expect(detectBoloLanguage("मेरा बैलेंस कितना है")).toBe("hi-IN");
    expect(detectBoloLanguage("Sharma ko 10 din aur de dun?")).toBe("en-IN");
    expect(detectBoloLanguage("Can I afford a 20,000 rupee order on Monday?")).toBe("en-IN");
    expect(detectBoloLanguage("")).toBe("en-IN");
  });
});

describe("pickBoloVoice", () => {
  it("prefers an exact case-insensitive match", () => {
    const hi = voice("hi-IN");
    expect(pickBoloVoice([voice("en-US"), hi], "HI-in")).toBe(hi);
  });

  it("falls back to the language prefix", () => {
    const hi = voice("hi");
    expect(pickBoloVoice([voice("en-US"), hi], "hi-IN")).toBe(hi);

    const en = voice("en-US");
    expect(pickBoloVoice([en, voice("hi-IN")], "en-GB")).toBe(en);
  });

  it("returns null when nothing matches, without substituting English for Hindi", () => {
    expect(pickBoloVoice([voice("en-US")], "hi-IN")).toBeNull();
    expect(pickBoloVoice([], "en-IN")).toBeNull();
    expect(pickBoloVoice([voice("en-US")], "")).toBeNull();
  });
});

describe("boloSpeechSupported", () => {
  it("is true only for a synth with a speak function", () => {
    expect(boloSpeechSupported(makeSynth() as unknown as SpeechSynthesis)).toBe(true);
    expect(boloSpeechSupported(null)).toBe(false);
    expect(boloSpeechSupported({} as SpeechSynthesis)).toBe(false);
  });

  it("is false in an environment without speechSynthesis", () => {
    expect(boloSpeechSupported()).toBe(false);
  });
});

describe("speakBoloText", () => {
  it("cancels first, then speaks with the detected language, voice and rate 1", () => {
    const synth = makeSynth([voice("en-US"), voice("hi-IN")]);
    const createUtterance = makeUtteranceFactory();
    const onEnd = vi.fn();

    const spoken = speakBoloText("मेरा बैलेंस कितना है", {
      synth: synth as unknown as SpeechSynthesis,
      createUtterance,
      onEnd,
    });

    expect(spoken).toBe(true);
    expect(synth.cancel.mock.invocationCallOrder[0]).toBeLessThan(synth.speak.mock.invocationCallOrder[0]);
    const utterance = lastUtterance(createUtterance);
    expect(utterance.text).toBe("मेरा बैलेंस कितना है");
    expect(utterance.lang).toBe("hi-IN");
    expect(utterance.voice?.lang).toBe("hi-IN");
    expect(utterance.rate).toBe(1);
    expect(synth.speak).toHaveBeenCalledTimes(1);

    utterance.onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("uses the requested language even when no voice matches it", () => {
    const synth = makeSynth([voice("en-US")]);
    const createUtterance = makeUtteranceFactory();

    const spoken = speakBoloText("मेरा बैलेंस कितना है", {
      synth: synth as unknown as SpeechSynthesis,
      createUtterance,
    });

    expect(spoken).toBe(true);
    const utterance = lastUtterance(createUtterance);
    expect(utterance.lang).toBe("hi-IN");
    expect(utterance.voice).toBeNull();
  });

  it("honours an explicit lang option over detection", () => {
    const synth = makeSynth([voice("en-GB")]);
    const createUtterance = makeUtteranceFactory();

    speakBoloText("Hello there", {
      synth: synth as unknown as SpeechSynthesis,
      createUtterance,
      lang: "en-GB",
    });

    expect(lastUtterance(createUtterance).lang).toBe("en-GB");
  });

  it("returns false for empty text, a missing synth, and a throwing utterance factory", () => {
    const synth = makeSynth();
    const createUtterance = makeUtteranceFactory();
    expect(
      speakBoloText("   ", { synth: synth as unknown as SpeechSynthesis, createUtterance }),
    ).toBe(false);
    expect(synth.speak).not.toHaveBeenCalled();

    expect(speakBoloText("Hello", { synth: null, createUtterance })).toBe(false);
    expect(speakBoloText("Hello")).toBe(false);

    expect(
      speakBoloText("Hello", {
        synth: synth as unknown as SpeechSynthesis,
        createUtterance: () => {
          throw new Error("no utterance");
        },
      }),
    ).toBe(false);
  });
});

describe("stopBoloSpeech", () => {
  it("cancels playback", () => {
    const synth = makeSynth();
    stopBoloSpeech(synth as unknown as SpeechSynthesis);
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });

  it("is safe with no synth available", () => {
    expect(() => stopBoloSpeech(null)).not.toThrow();
    expect(() => stopBoloSpeech()).not.toThrow();
  });
});
