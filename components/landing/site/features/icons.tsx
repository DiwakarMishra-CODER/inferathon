import type { CSSProperties } from "react";
import { SvgIcon } from "../shared/icons";

type P = { className?: string; style?: CSSProperties };

/** Scan corners around a rounded page (Mockup 4's Scan Bills tile). */
export const ScanPage = (p: P) => (
  <SvgIcon {...p}>
    <path d="M3.5 8V6A2.5 2.5 0 0 1 6 3.5h2M16 3.5h2A2.5 2.5 0 0 1 20.5 6v2M20.5 16v2a2.5 2.5 0 0 1-2.5 2.5h-2M8 20.5H6A2.5 2.5 0 0 1 3.5 18v-2" />
    <rect x="7.5" y="7.5" width="9" height="9" rx="2" />
  </SvgIcon>
);

/** "A" and "अ": the multilingual tile (Latin and Devanagari letters, decorative). */
export function LettersIcon({ className }: { className?: string }) {
  return (
    <span className={className} aria-hidden="true">
      <span>A</span>
      <span lang="hi">अ</span>
    </span>
  );
}
