"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Fire this to replay one observed group's entrance: `replaySection(element)` (see Replay in the intelligence section). */
export const REPLAY_EVENT = "lp:replay";

/**
 * Replays the entrance of an observed group: removes data-inview, forces a style flush, then sets it again on the
 * next frame, so every [data-reveal] and [data-draw] inside runs again. Does nothing when motion is off.
 */
export function replaySection(el: HTMLElement | null) {
  if (!el) return;
  const root = el.closest<HTMLElement>("[data-motion]");
  if (root?.dataset.motion !== "on") return;
  delete el.dataset.inview;
  void el.offsetWidth;
  requestAnimationFrame(() => {
    el.dataset.inview = "";
    el.dispatchEvent(new CustomEvent(REPLAY_EVENT, { bubbles: true }));
  });
}

/**
 * The landing page's one motion engine. Renders the root element and, once mounted:
 * - turns motion on (data-motion="on") unless the visitor prefers reduced motion;
 * - watches every [data-observe] inside with ONE IntersectionObserver: data-inview is set once (entrances never
 *   repeat on small scrolls), data-onscreen follows visibility so idle loops pause off screen;
 * - marks the root data-hidden while the tab is hidden, which pauses every loop.
 * Without JavaScript nothing waits: all content is visible.
 */
export function MotionRoot({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-observe]"));

    const setMotion = () => {
      if (reduce.matches) {
        delete root.dataset.motion;
        targets.forEach((el) => (el.dataset.inview = ""));
      } else {
        root.dataset.motion = "on";
      }
    };

    // Anything already on screen at mount is marked in view in the same frame, so it never flashes hidden.
    const viewH = window.innerHeight;
    targets.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < viewH * 0.92 && r.bottom > 0) {
        el.dataset.inview = "";
        el.dataset.onscreen = "";
      }
    });
    setMotion();

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) {
            el.dataset.onscreen = "";
            if (!("inview" in el.dataset)) el.dataset.inview = "";
          } else {
            delete el.dataset.onscreen;
          }
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.08 },
    );
    targets.forEach((el) => io.observe(el));

    const onVisibility = () => {
      if (document.hidden) root.dataset.hidden = "";
      else delete root.dataset.hidden;
    };
    document.addEventListener("visibilitychange", onVisibility);
    reduce.addEventListener("change", setMotion);

    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reduce.removeEventListener("change", setMotion);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
