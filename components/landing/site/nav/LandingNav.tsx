"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ANCHORS, LINKS } from "../content";
import { TmrwLogo } from "../shared/Brand";
import { LandingButton } from "../shared/Button";
import { Close, Menu } from "../shared/icons";
import s from "./nav.module.css";

const NAV_LINKS = [
  { href: `#${ANCHORS.how}`, label: "How it works" },
  { href: `#${ANCHORS.features}`, label: "Features" },
  { href: `#${ANCHORS.problem}`, label: "For Indian Businesses" },
] as const;

/** Nothing on the landing page is a video: this opens the animated agent story instead. */
const WATCH = { href: `#${ANCHORS.how}`, label: "Watch it work" } as const;

/**
 * The landing page's sticky top bar (Mockup 1, top 92px). Transparent over the hero; once the page has scrolled 24px
 * it gets a cream background and a hairline (no blur). Below 1180px the links fold into a menu button: Escape or a
 * link closes it and focus returns to the button.
 */
export function LandingNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      setScrolled(window.scrollY > 24);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false);
    };
    const wide = window.matchMedia("(min-width: 1180px)");
    const onWide = () => wide.matches && close(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      wide.removeEventListener("change", onWide);
    };
  }, [open, close]);

  return (
    <header
      className={s.nav}
      data-scrolled={scrolled || open ? "" : undefined}
      data-intro="down"
      style={{ "--d": "0ms" } as CSSProperties}
    >
      <div className={s.inner}>
        <a className={s.brand} href={`#${ANCHORS.top}`}>
          <TmrwLogo accent="leaf" className={s.logo} label="tmrw, back to top" />
        </a>

        <nav className={s.links} aria-label="Main">
          <ul>
            {NAV_LINKS.map((l) => (
              <li key={l.href + l.label}>
                <a className={s.link} href={l.href}>
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className={s.actions}>
          <LandingButton href={WATCH.href} variant="ghost" icon="play" className={`${s.btn} ${s.watch}`}>
            {WATCH.label}
          </LandingButton>
          <LandingButton href={LINKS.demo} variant="primary" icon="arrow" className={`${s.btn} ${s.try}`}>
            Try tmrw
          </LandingButton>
          <button
            ref={buttonRef}
            type="button"
            className={s.menuBtn}
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <Close className={s.menuIcon} /> : <Menu className={s.menuIcon} />}
          </button>
        </div>
      </div>

      <div ref={panelRef} id={menuId} className={s.panel} hidden={!open}>
        <nav aria-label="Main">
          <ul className={s.panelList}>
            {NAV_LINKS.map((l) => (
              <li key={l.href + l.label}>
                <a className={s.panelLink} href={l.href} onClick={() => close(false)}>
                  {l.label}
                </a>
              </li>
            ))}
            <li>
              <a className={s.panelLink} href={WATCH.href} onClick={() => close(false)}>
                {WATCH.label}
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
