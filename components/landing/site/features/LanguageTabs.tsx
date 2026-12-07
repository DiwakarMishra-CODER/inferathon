"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { STORY } from "../content";
import s from "./features.module.css";

/**
 * One supplier message in three languages, read to the same result. A real tablist (arrow keys, Home, End). When it
 * first comes into view it moves on by itself at most twice (within 5 s), and stops for good as soon as the visitor
 * touches it. Never under reduced motion. Example text only: nothing is translated here.
 */
const LANGS = [
  { id: "hindi", label: "Hindi", lang: "hi", line: "दूध का बिल ₹62,000 हो गया, गुरुवार तक भेज दें" },
  { id: "english", label: "English", lang: "en", line: "Milk bill is ₹62,000, send it by Thursday" },
  { id: "hinglish", label: "Hinglish", lang: "hi-Latn", line: "Doodh ka bill 62k ho gaya, guruvar tak bhej dena" },
] as const;

const ADVANCE_MS = 2200;

export function LanguageTabs() {
  const [active, setActive] = useState(0);
  const uid = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const timers = useRef<number[]>([]);
  const touched = useRef(false);

  const stopAuto = () => {
    touched.current = true;
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  useEffect(() => {
    const el = rootRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        if (touched.current) return;
        timers.current.push(window.setTimeout(() => !touched.current && setActive(1), ADVANCE_MS));
        timers.current.push(window.setTimeout(() => !touched.current && setActive(2), ADVANCE_MS * 2));
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    const pending = timers.current;
    return () => {
      io.disconnect();
      pending.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const select = (i: number, focus = false) => {
    stopAuto();
    setActive(i);
    if (focus) tabs.current[i]?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = LANGS.length;
    const next =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? (i + 1) % n
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? (i - 1 + n) % n
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    select(next, true);
  };

  return (
    <div ref={rootRef} className={s.lang} onPointerDown={stopAuto}>
      <div className={s.langTabs} role="tablist" aria-label="Message language" aria-orientation="vertical">
        {LANGS.map((l, i) => (
          <button
            key={l.id}
            ref={(b) => {
              tabs.current[i] = b;
            }}
            id={`${uid}-tab-${l.id}`}
            type="button"
            role="tab"
            aria-selected={active === i}
            aria-controls={`${uid}-panel`}
            tabIndex={active === i ? 0 : -1}
            className={`${s.langTab} ${s[`lang_${l.id}`]}`}
            onClick={() => select(i)}
            onKeyDown={(e) => onKey(e, i)}
            onFocus={stopAuto}
          >
            {l.label}
          </button>
        ))}
      </div>
      <div id={`${uid}-panel`} className={s.langPanel} role="tabpanel" aria-labelledby={`${uid}-tab-${LANGS[active].id}`}>
        <div className={s.langStack}>
          {LANGS.map((l, i) => (
            <p key={l.id} className={s.langLine} lang={l.lang} data-active={active === i} aria-hidden={active !== i}>
              &ldquo;{l.line}&rdquo;
            </p>
          ))}
        </div>
        <p className={s.langResult}>
          <span className={s.langResultLabel}>Read as</span> ₹62,000 - {STORY.shortDay}
        </p>
      </div>
    </div>
  );
}
