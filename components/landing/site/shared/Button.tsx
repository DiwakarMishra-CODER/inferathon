import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ArrowRight, Play } from "./icons";
import s from "./shared.module.css";

type Variant = "primary" | "ghost" | "cream";

/**
 * Every landing call to action. Internal routes ("/demo") use next/link; in-page anchors ("#how-it-works") and
 * external URLs use a plain anchor. External links open in a new tab with rel="noopener noreferrer".
 * Never pass href="#": every button goes somewhere real.
 */
export function LandingButton({
  href,
  children,
  variant = "primary",
  icon,
  className,
  style,
  ...rest
}: {
  href: string;
  children: ReactNode;
  variant?: Variant;
  /** "arrow" after the label, "play" before it, or none. */
  icon?: "arrow" | "play";
  className?: string;
  style?: CSSProperties;
  "data-intro"?: string;
  "data-reveal"?: string;
  "aria-label"?: string;
}) {
  const cls = `${s.btn} ${s[variant]} ${className ?? ""}`;
  const inner = (
    <>
      {icon === "play" && <Play className={s.btnPlay} />}
      <span>{children}</span>
      {icon === "arrow" && <ArrowRight className={s.btnArrow} />}
    </>
  );
  if (href.startsWith("/")) {
    return (
      <Link href={href} className={cls} style={style} {...rest}>
        {inner}
      </Link>
    );
  }
  const external = /^https?:/.test(href);
  return (
    <a href={href} className={cls} style={style} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...rest}>
      {inner}
    </a>
  );
}
