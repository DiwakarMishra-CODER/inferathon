import type { CSSProperties, ReactNode } from "react";

/**
 * The landing page's line icons, drawn to match the mockups: 24px grid, 2px round strokes, currentColor.
 * Decorative by default (aria-hidden). Pass `title` only when an icon is the sole label of something.
 * Section-specific icons can be added in a section's own file with <SvgIcon>.
 * No sparkle and no lightning-bolt icons (AGENTS.md section 7).
 */
export function SvgIcon({
  children,
  className,
  style,
  title,
  strokeWidth = 2,
  viewBox = "0 0 24 24",
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
  strokeWidth?: number;
  viewBox?: string;
}) {
  return (
    <svg
      className={className}
      style={style}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true, focusable: false })}
    >
      {children}
    </svg>
  );
}

type P = { className?: string; style?: CSSProperties; title?: string };

export const ArrowRight = (p: P) => (
  <SvgIcon {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </SvgIcon>
);
export const ChevronRight = (p: P) => (
  <SvgIcon {...p}>
    <path d="m9 6 6 6-6 6" />
  </SvgIcon>
);
export const ChevronDown = (p: P) => (
  <SvgIcon {...p}>
    <path d="m6 9 6 6 6-6" />
  </SvgIcon>
);
export const Play = (p: P) => (
  <SvgIcon {...p}>
    <path d="M7 4.8v14.4a.6.6 0 0 0 .9.5l11.4-7.2a.6.6 0 0 0 0-1L7.9 4.3a.6.6 0 0 0-.9.5Z" />
  </SvgIcon>
);
export const PlayFilled = (p: P) => (
  <SvgIcon {...p} strokeWidth={0}>
    <path d="M8 5.2v13.6c0 .8.9 1.3 1.6.8l10.3-6.8a1 1 0 0 0 0-1.6L9.6 4.4C8.9 3.9 8 4.4 8 5.2Z" fill="currentColor" />
  </SvgIcon>
);
export const Check = (p: P) => (
  <SvgIcon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </SvgIcon>
);
export const Close = (p: P) => (
  <SvgIcon {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </SvgIcon>
);
export const Menu = (p: P) => (
  <SvgIcon {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </SvgIcon>
);
export const ChatDots = (p: P) => (
  <SvgIcon {...p}>
    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.3a.5.5 0 0 1-.8-.4V17h0A1 1 0 0 1 4 16Z" />
    <path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" strokeWidth={2.6} />
  </SvgIcon>
);
export const Bars = (p: P) => (
  <SvgIcon {...p}>
    <rect x="3.5" y="13" width="4" height="7" rx="1" />
    <rect x="10" y="9" width="4" height="11" rx="1" />
    <rect x="16.5" y="4" width="4" height="16" rx="1" />
  </SvgIcon>
);
export const Calendar = (p: P) => (
  <SvgIcon {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
    <path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" strokeWidth={2.4} />
  </SvgIcon>
);
export const CalendarCheck = (p: P) => (
  <SvgIcon {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
    <path d="m8.8 15 2.2 2.2 4.4-4.4" />
  </SvgIcon>
);
export const ShieldCheck = (p: P) => (
  <SvgIcon {...p}>
    <path d="M12 3 5 5.8v5.6c0 4.4 3 8.2 7 9.6 4-1.4 7-5.2 7-9.6V5.8Z" />
    <path d="m8.8 12.2 2.3 2.3 4.3-4.6" />
  </SvgIcon>
);
export const Users = (p: P) => (
  <SvgIcon {...p}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5" />
    <path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4M17.5 14.8c1.8.8 3 2.6 3.5 5.2" />
  </SvgIcon>
);
export const Calculator = (p: P) => (
  <SvgIcon {...p}>
    <rect x="5" y="3" width="14" height="18" rx="2.5" />
    <rect x="8" y="6" width="8" height="3.5" rx=".8" />
    <path d="M8.5 13h.01M12 13h.01M15.5 13h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01" strokeWidth={2.6} />
  </SvgIcon>
);
export const Database = (p: P) => (
  <SvgIcon {...p}>
    <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
    <path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13" />
    <path d="M4.5 9.8c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8M4.5 14.2c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
  </SvgIcon>
);
export const Search = (p: P) => (
  <SvgIcon {...p}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m15.5 15.5 5 5" />
  </SvgIcon>
);
export const Network = (p: P) => (
  <SvgIcon {...p}>
    <circle cx="12" cy="5" r="2.2" />
    <circle cx="5.5" cy="18.5" r="2.2" />
    <circle cx="18.5" cy="18.5" r="2.2" />
    <circle cx="12" cy="12.5" r="1.6" />
    <path d="M12 7.2v3.7M10.8 13.6l-3.8 3.4M13.2 13.6l3.8 3.4" />
  </SvgIcon>
);
export const Refresh = (p: P) => (
  <SvgIcon {...p}>
    <path d="M19.5 8.5A8 8 0 0 0 5.6 6.8L4 8.5" />
    <path d="M4 4.5v4h4" />
    <path d="M4.5 15.5a8 8 0 0 0 13.9 1.7L20 15.5" />
    <path d="M20 19.5v-4h-4" />
  </SvgIcon>
);
export const Target = (p: P) => (
  <SvgIcon {...p}>
    <circle cx="11" cy="13" r="8" />
    <circle cx="11" cy="13" r="4.2" />
    <path d="m11 13 8.5-8.5M16.5 4.5h3v3" />
  </SvgIcon>
);
export const Layers = (p: P) => (
  <SvgIcon {...p}>
    <path d="m12 3 9 4.8-9 4.8-9-4.8Z" />
    <path d="m3 12.2 9 4.8 9-4.8" />
    <path d="m3 16.6 9 4.8 9-4.8" />
  </SvgIcon>
);
export const TrendUp = (p: P) => (
  <SvgIcon {...p}>
    <path d="m3 17 6-6 4 4 8-8" />
    <path d="M15 7h6v6" />
  </SvgIcon>
);
export const Document = (p: P) => (
  <SvgIcon {...p}>
    <path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8Z" />
    <path d="M14 3v5h5M8.5 12.5h7M8.5 16h7" />
  </SvgIcon>
);
export const Mic = (p: P) => (
  <SvgIcon {...p}>
    <rect x="8.5" y="3" width="7" height="12" rx="3.5" />
    <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V21M8.5 21h7" />
  </SvgIcon>
);
export const Scan = (p: P) => (
  <SvgIcon {...p}>
    <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
    <path d="M8 12h8" />
  </SvgIcon>
);
export const Translate = (p: P) => (
  <SvgIcon {...p}>
    <path d="M3 19 7.5 6 12 19M4.6 14.5h5.8" />
    <path d="M13 9h8M17 7v2M14.5 9c.6 3 2.6 5.6 6 7M19.5 9c-.6 3-2.4 5.4-5 7" />
  </SvgIcon>
);
export const Clock = (p: P) => (
  <SvgIcon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </SvgIcon>
);
export const Coins = (p: P) => (
  <SvgIcon {...p}>
    <ellipse cx="10" cy="6" rx="6" ry="2.5" />
    <path d="M4 6v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6" />
    <path d="M4 10v4c0 1.4 2.7 2.5 6 2.5 1 0 2-.1 2.8-.3" />
    <ellipse cx="16" cy="15.5" rx="4.5" ry="2" />
    <path d="M11.5 15.5v3c0 1.1 2 2 4.5 2s4.5-.9 4.5-2v-3" />
  </SvgIcon>
);
export const Truck = (p: P) => (
  <SvgIcon {...p}>
    <path d="M2.5 6.5h11v10h-11Z" />
    <path d="M13.5 9.5h4l3.5 3.5v3.5h-7.5" />
    <circle cx="6.5" cy="17.5" r="1.8" />
    <circle cx="17" cy="17.5" r="1.8" />
  </SvgIcon>
);
/** A split path: one way, then two choices (recovery options; replaces the mockups' lightning bolt). */
export const Route = (p: P) => (
  <SvgIcon {...p}>
    <path d="M6 21V12a4 4 0 0 1 4-4h8" />
    <path d="m15 5 3 3-3 3" />
    <path d="M6 13a4 4 0 0 0 4 4h4" />
  </SvgIcon>
);
export const Hand = (p: P) => (
  <SvgIcon {...p}>
    <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v7.5c0 4-2.6 7-6.4 7-2.5 0-4-1-5.3-3L3.6 14a1.5 1.5 0 0 1 2.3-1.9L8 14" />
  </SvgIcon>
);
export const Rupee = (p: P) => (
  <SvgIcon {...p}>
    <path d="M7 5h10M7 9h10M7 5h3.5a4 4 0 0 1 0 8H7l7.5 7" />
  </SvgIcon>
);
export const Lock = (p: P) => (
  <SvgIcon {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
    <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
  </SvgIcon>
);
export const Home = (p: P) => (
  <SvgIcon {...p}>
    <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-6h-6v6H5.5A1.5 1.5 0 0 1 4 19Z" />
  </SvgIcon>
);
export const Bell = (p: P) => (
  <SvgIcon {...p}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </SvgIcon>
);
/** Brand glyphs (filled). */
export const WhatsApp = (p: P) => (
  <SvgIcon {...p} strokeWidth={0}>
    <path
      fill="currentColor"
      d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.3 4.7 4.8-1.3A9.8 9.8 0 1 0 12 2.2Zm0 17.9a8.1 8.1 0 0 1-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A8.1 8.1 0 1 1 12 20.1Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.6 6.6 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.2c0-.1-.2-.2-.5-.3Z"
    />
  </SvgIcon>
);
export const GitHub = (p: P) => (
  <SvgIcon {...p} strokeWidth={0}>
    <path
      fill="currentColor"
      d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .8.1-.6.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.8 1a9.5 9.5 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1a3.6 3.6 0 0 1 .1 2.7 3.9 3.9 0 0 1 1 2.7c0 3.9-2.3 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"
    />
  </SvgIcon>
);
