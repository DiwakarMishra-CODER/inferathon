import type { CSSProperties, ReactNode } from "react";
import { Ticks } from "./Brand";
import s from "./shared.module.css";

/**
 * The pill above every section heading ("The Problem", "Trusted and reliable"). The mockups' sparkle is replaced by
 * the tmrw tick mark or a line icon (AGENTS.md section 7: no sparkle icons).
 */
export function Badge({
  children,
  icon,
  className,
  style,
  ...rest
}: {
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  style?: CSSProperties;
  "data-reveal"?: string;
  "data-intro"?: string;
}) {
  return (
    <p className={`${s.badge} ${className ?? ""}`} style={style} {...rest}>
      <span className={s.badgeIcon} aria-hidden="true">
        {icon ?? <Ticks className={s.badgeTicks} />}
      </span>
      <span>{children}</span>
    </p>
  );
}

/**
 * A word with the orange hand-drawn underline beneath it (an SVG path that draws itself). `tone` colours the word:
 * green italic (hero, problem, intelligence), orange italic (trust, outcomes, closing) or plain (features).
 * `draw`: "intro" draws on page load (hero), "reveal" when the section scrolls into view.
 */
export function Underlined({
  children,
  tone = "green",
  draw = "reveal",
  className,
  lineClassName,
  delay = "500ms",
}: {
  children: ReactNode;
  tone?: "green" | "orange" | "plain";
  draw?: "intro" | "reveal";
  className?: string;
  lineClassName?: string;
  delay?: string;
}) {
  const toneClass = tone === "green" ? s.emGreen : tone === "orange" ? s.emOrange : "";
  const drawAttr = draw === "intro" ? { "data-intro": "draw" } : { "data-draw": "" };
  return (
    <span className={`${s.underlined} ${toneClass} ${className ?? ""}`}>
      {children}
      <svg className={`${s.underline} ${lineClassName ?? ""}`} viewBox="0 0 240 18" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path
          d="M3 12.5C48 6.2 118 3.6 176 5.4c22 .7 42 2.4 61 5.6"
          fill="none"
          stroke="var(--lp-orange)"
          strokeWidth="5.5"
          strokeLinecap="round"
          pathLength={1}
          style={{ "--d": delay } as CSSProperties}
          {...drawAttr}
        />
      </svg>
    </span>
  );
}

/** Text only screen readers hear. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className={s.srOnly}>{children}</span>;
}

/** A small "Illustration" / "Simulated" label: anything not live says so (AGENTS.md section 3.6). */
export function Label({ children = "Illustration", className, tone = "light" }: { children?: ReactNode; className?: string; tone?: "light" | "dark" }) {
  return <span className={`${s.label} ${tone === "dark" ? s.labelDark : ""} ${className ?? ""}`}>{children}</span>;
}
