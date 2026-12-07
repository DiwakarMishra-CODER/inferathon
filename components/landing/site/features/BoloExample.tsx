"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { STORY } from "../content";
import { PlayFilled } from "../shared/icons";
import { Label } from "../shared/Text";
import { Waveform } from "../intelligence/icons";
import s from "./features.module.css";

/**
 * "Just Bolo": an example voice question. Pressing the button animates the waveform, then shows what was heard and
 * the answer. It never touches the microphone and plays no audio: the transcript and the answer are fixed example
 * text built from the STORY constants.
 */
const QUESTION = "Shubh Vivah ka kitna baaki hai?";
const PLAY_MS = 1800;

type Phase = "idle" | "playing" | "done";

const noop = () => () => {};

export function BoloExample() {
  const [state, setPhase] = useState<Phase>("idle");
  // Server render and no-JS: the example is shown complete. Once hydrated it waits for a press.
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const phase: Phase = hydrated ? state : "done";
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const play = () => {
    window.clearTimeout(timer.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPhase("done");
      return;
    }
    setPhase("playing");
    timer.current = window.setTimeout(() => setPhase("done"), PLAY_MS);
  };

  return (
    <div className={s.bolo} data-phase={phase}>
      <Label className={s.boloLabel}>Example</Label>
      <button
        type="button"
        className={s.boloBtn}
        onClick={play}
        aria-label={phase === "done" ? "Play example again" : "Play example"}
        aria-describedby="bolo-heard"
      >
        <span className={s.boloPlay} aria-hidden="true">
          <PlayFilled className={s.boloPlayIcon} />
        </span>
        <Waveform className={s.boloWave} barClassName={s.boloBar} />
        <span className={s.boloTime} aria-hidden="true">
          0:14
        </span>
      </button>
      <p id="bolo-heard" className={s.boloOut} aria-live="polite">
        {phase === "done" ? (
          <>
            <span className={s.boloQ} lang="hi-Latn">
              &ldquo;{QUESTION}&rdquo;
            </span>
            <span className={s.boloA}>
              {STORY.stillPromised} still promised of {STORY.promised}.
            </span>
          </>
        ) : (
          <span className={s.boloHint}>{phase === "playing" ? "Playing the example, no sound" : "Press play to see an example question."}</span>
        )}
      </p>
    </div>
  );
}
