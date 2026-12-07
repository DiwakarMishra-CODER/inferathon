import type { CSSProperties } from "react";

/** Small drawings only the problem scene uses. All decorative: the text next to them carries the meaning. */
type P = { className?: string; style?: CSSProperties };

/** WhatsApp's blue double tick (read). */
export function ReadTicks({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 20 12" aria-hidden="true" focusable="false">
      <path d="M1.2 6.6 4.3 9.6 10.4 2.2M8.6 8.4 9.8 9.6 15.9 2.2" fill="none" stroke="#3b9fd8" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The supplier's orange delivery truck, filled like the mockup's. */
export function TruckFilled({ className }: P) {
  return (
    <svg className={className} viewBox="0 0 56 40" aria-hidden="true" focusable="false">
      <rect x="2" y="5" width="33" height="24" rx="3" fill="#f49a2e" />
      <rect x="6" y="9" width="25" height="3" rx="1.5" fill="#ffd29a" opacity="0.7" />
      <path d="M35 12h10.5c1 0 1.9.5 2.4 1.3l5 7.2c.3.5.6 1.1.6 1.7V27a2 2 0 0 1-2 2H35Z" fill="#f28a17" />
      <path d="M39 15.5h6l3.6 5.2H39Z" fill="#fff3e2" />
      <rect x="2" y="27" width="51" height="4" rx="2" fill="#e27b0d" />
      <circle cx="13" cy="32" r="5" fill="#5a4636" />
      <circle cx="13" cy="32" r="2" fill="#f3e6d6" />
      <circle cx="44" cy="32" r="5" fill="#5a4636" />
      <circle cx="44" cy="32" r="2" fill="#f3e6d6" />
    </svg>
  );
}

/** A speech-bubble tail (points down and to the right; mirror it with CSS for the left side). */
export function BubbleTail({ className, fill, stroke }: P & { fill: string; stroke: string }) {
  return (
    <svg className={className} viewBox="0 0 40 34" aria-hidden="true" focusable="false">
      <path d="M3 0C9 11 20 23 36 31 29 21 26 11 26 0Z" fill={fill} />
      <path d="M3 1.2C9 11.5 20 23 36 31 29 21 26 11 26 1.2" fill="none" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** A thin dashed connector in the scene (desktop only). */
export function Dashed({ d, className }: P & { d: string }) {
  return <path className={className} d={d} fill="none" stroke="#b7a998" strokeWidth="2" strokeLinecap="round" strokeDasharray="6 8" />;
}
