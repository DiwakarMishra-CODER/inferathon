import type { CSSProperties } from "react";
import { SvgIcon } from "../shared/icons";

type P = { className?: string; style?: CSSProperties; title?: string };

/** Ranked list with an up-down arrow: the reranker picking which order a vague promise is about. */
export const Rank = (p: P) => (
  <SvgIcon {...p}>
    <path d="M4 6h9M4 12h6.5M4 18h4" />
    <path d="M17.5 4.5v15M14.5 7.5l3-3 3 3M14.5 16.5l3 3 3-3" />
  </SvgIcon>
);

/** An eye: tmrw keeps watching a promise (the daily check). */
export const Eye = (p: P) => (
  <SvgIcon {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </SvgIcon>
);

/** Heights of the voice-note waveform bars (0-1), drawn by code, not from audio. */
const BARS = [0.25, 0.4, 0.3, 0.65, 0.45, 0.85, 0.55, 0.35, 0.75, 1, 0.6, 0.4, 0.7, 0.9, 0.5, 0.3, 0.45, 0.25, 0.35, 0.2, 0.15];

/** A voice-note waveform: rounded bars, currentColor. Decorative. */
export function Waveform({ className, barClassName }: { className?: string; barClassName?: string }) {
  const gap = 5.4;
  return (
    <svg className={className} viewBox={`0 0 ${BARS.length * gap} 24`} aria-hidden="true" focusable="false">
      {BARS.map((h, i) => {
        const len = Math.max(2.4, h * 22);
        return (
          <rect
            key={i}
            className={barClassName}
            x={i * gap + 1}
            y={12 - len / 2}
            width="2.6"
            height={len}
            rx="1.3"
            fill="currentColor"
            style={{ "--i": i } as CSSProperties}
          />
        );
      })}
    </svg>
  );
}
