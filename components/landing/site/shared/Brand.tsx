import type { CSSProperties } from "react";
import { SL_MARK, SL_WORD } from "./superlinked-paths";
import s from "./shared.module.css";

/**
 * The official Superlinked logo (mark in Superlinked orange, wordmark in the current text colour, so it reads on cream
 * and on the dark closing section). Paths copied unchanged from superlinked.com. `markOnly` drops the wordmark.
 */
export function SuperlinkedLogo({
  className,
  title = "Superlinked",
  markOnly = false,
  style,
}: {
  className?: string;
  title?: string;
  markOnly?: boolean;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={className}
      style={style}
      viewBox={markOnly ? "0 0 29 37" : "0 0 160 37"}
      role="img"
      aria-label={title}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {!markOnly && SL_WORD.map((d) => <path key={d.slice(0, 24)} d={d} fill="currentColor" />)}
      {SL_MARK.map((d) => (
        <path key={d.slice(0, 24)} d={d} fill="#FE552E" />
      ))}
    </svg>
  );
}

/** Three short orange strokes: tmrw's "something just happened" mark (the mockups' accent; replaces sparkles). */
export function Ticks({ className, style, draw }: { className?: string; style?: CSSProperties; draw?: "intro" | "reveal" }) {
  const attr = draw === "intro" ? { "data-intro": "draw" } : draw === "reveal" ? { "data-draw": "" } : {};
  return (
    <svg className={className} style={style} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <g fill="none" stroke="var(--lp-orange)" strokeWidth="4.2" strokeLinecap="round">
        <path d="M8 4 L10 15" pathLength={1} {...attr} />
        <path d="M22 9 L15.5 18" pathLength={1} {...attr} style={{ "--d": "90ms" } as CSSProperties} />
        <path d="M33 21 L21 24" pathLength={1} {...attr} style={{ "--d": "180ms" } as CSSProperties} />
      </g>
    </svg>
  );
}

/**
 * The tmrw wordmark: "tmrw" in bold Google Sans with an orange accent. `leaf` is the nav's single orange stroke
 * (Mockup 1); `ticks` is the three-stroke version (Mockups 5 and 7). Colour follows the text colour.
 */
export function TmrwLogo({
  accent = "leaf",
  className,
  style,
  label = "tmrw",
}: {
  accent?: "leaf" | "ticks";
  className?: string;
  style?: CSSProperties;
  label?: string;
}) {
  return (
    <span className={`${s.logo} ${className ?? ""}`} style={style} role="img" aria-label={label}>
      <span aria-hidden="true">tmrw</span>
      {accent === "leaf" ? (
        <svg className={s.logoLeaf} viewBox="0 0 20 24" aria-hidden="true" focusable="false">
          <path d="M18.6 1.2C12.2 2 7.4 6.6 4.2 13.4 2.9 16.2 2 19.4 1.5 22.6 6.4 21 11.4 17.6 14.6 12.8 16.9 9.4 18.2 5.4 18.6 1.2Z" fill="var(--lp-orange)" />
        </svg>
      ) : (
        <Ticks className={s.logoTicks} />
      )}
    </span>
  );
}
