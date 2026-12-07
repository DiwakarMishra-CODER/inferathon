"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { STORY } from "../content";
import { TmrwLogo } from "../shared/Brand";
import { Bars, Calendar, Check, Document, Home, Route, ShieldCheck, TrendUp, WhatsApp } from "../shared/icons";
import { Label } from "../shared/Text";
import { OUTCOME_WORD, SCENARIOS, type GuardScenario } from "./guard-scenarios";
import t from "./trust.module.css";

type Phase = "idle" | "checking" | "decided" | "approved" | "declined";

const STEP_MS = 480;

const ROWS = [
  {
    key: "remind",
    tile: "wa",
    title: `Payment due from ${STORY.customerShort}`,
    meta: `${STORY.stillPromised} - promised Mon 7 Dec`,
    action: "Remind",
    scenario: "remind",
  },
  {
    key: "ask",
    tile: "doc",
    title: `${STORY.dairy} milk bill`,
    meta: `${STORY.milk} - due ${STORY.shortDay}`,
    action: "Ask",
    scenario: "move",
  },
  {
    key: "review",
    tile: "trend",
    title: "Cash flow alert",
    meta: `${STORY.belowMinimum} below your minimum on ${STORY.shortDay}`,
    action: "Review",
    scenario: "move",
  },
] as const;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The laptop on the trust section (Mockup 5), built in HTML so its screen is real, readable content. The row buttons
 * open an illustration of a proposal passing the Margin Guard: the rules that apply tick in one by one, the decision
 * is "Needs your OK", and the visitor plays the owner (Approve / Not now). The move-payment proposal also plays once
 * by itself when the laptop has been on screen for a moment (motion allowed, no click yet).
 * Nothing here calls the Guard, sends a message or moves money: it says so on screen.
 */
export function GuardLaptop() {
  const [scenario, setScenario] = useState<GuardScenario | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState(0);
  const opener = useRef<string>("review");
  const heading = useRef<HTMLParagraphElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const approveBtn = useRef<HTMLButtonElement>(null);
  const laptop = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const focusOnDecide = useRef(false);

  const start = useCallback((next: GuardScenario, fromUser: boolean) => {
    touched.current = true;
    focusOnDecide.current = fromUser;
    setScenario(next);
    if (prefersReducedMotion()) {
      setShown(next.rules.length);
      setPhase("decided");
    } else {
      setShown(0);
      setPhase("checking");
    }
  }, []);

  // Tick the rules in one by one, then show the decision.
  useEffect(() => {
    if (phase !== "checking" || !scenario) return;
    const id = window.setTimeout(
      () => {
        if (shown < scenario.rules.length) setShown(shown + 1);
        else setPhase("decided");
      },
      shown === 0 ? 260 : STEP_MS,
    );
    return () => window.clearTimeout(id);
  }, [phase, shown, scenario]);

  // Focus follows the visitor's own actions only (never on the automatic play).
  useEffect(() => {
    if (phase === "checking" && focusOnDecide.current) heading.current?.focus();
    if (phase === "decided" && focusOnDecide.current) approveBtn.current?.focus();
    if (phase === "approved" || phase === "declined") again.current?.focus();
  }, [phase]);

  // Play the move-payment check once, by itself, after the laptop has been in view for a moment.
  useEffect(() => {
    const el = laptop.current;
    if (!el || prefersReducedMotion() || !("IntersectionObserver" in window)) return;
    let timer = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        window.clearTimeout(timer);
        if (entry?.isIntersecting && !touched.current) {
          timer = window.setTimeout(() => {
            if (!touched.current) start(SCENARIOS.move, false);
            io.disconnect();
          }, 2400);
        }
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
    };
  }, [start]);

  const reset = () => {
    touched.current = true;
    setScenario(null);
    setPhase("idle");
    setShown(0);
    window.requestAnimationFrame(() => {
      laptop.current?.querySelector<HTMLButtonElement>(`button[data-row="${opener.current}"]`)?.focus();
    });
  };

  const decided = phase === "decided" || phase === "approved" || phase === "declined";

  return (
    <div className={t.laptop} ref={laptop}>
      <div className={t.lid}>
        <span className={t.camera} aria-hidden="true" />
        <div className={t.screen}>
          <div className={t.side} aria-hidden="true">
            <TmrwLogo accent="ticks" className={t.screenLogo} />
            <ul className={t.nav}>
              <li className={t.navOn}>
                <Home className={t.navIcon} />
                Home
              </li>
              <li>
                <Calendar className={t.navIcon} />
                Commitments
              </li>
              <li>
                <Bars className={t.navIcon} />
                Cash Flow
              </li>
              <li>
                <Route className={t.navIcon} />
                Actions
              </li>
            </ul>
          </div>

          <div className={t.main}>
            {scenario === null ? (
              <div className={t.home}>
                <p className={t.hello}>Good morning, Lakshmi.</p>
                <p className={t.helloSub}>Here&apos;s what needs your attention today.</p>
                <ul className={t.rows}>
                  {ROWS.map((row) => (
                    <li key={row.key} className={t.row}>
                      <span className={`${t.tile} ${t[`tile_${row.tile}`]}`} aria-hidden="true">
                        {row.tile === "wa" ? <WhatsApp /> : row.tile === "doc" ? <Document /> : <TrendUp />}
                      </span>
                      <span className={t.rowText}>
                        <span className={t.rowTitle}>{row.title}</span>
                        <span className={t.rowMeta}>{row.meta}</span>
                      </span>
                      <button
                        type="button"
                        className={t.rowBtn}
                        data-row={row.key}
                        aria-label={`${row.action}: see the Margin Guard check this (illustration)`}
                        onClick={() => {
                          opener.current = row.key;
                          start(SCENARIOS[row.scenario], true);
                        }}
                      >
                        {row.action}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className={t.guard}>
                <div className={t.guardHead}>
                  <p className={t.guardTitle} ref={heading} tabIndex={-1}>
                    <ShieldCheck className={t.guardIcon} />
                    Margin Guard check
                  </p>
                  <Label className={t.guardLabel}>Illustration - nothing is sent or moved</Label>
                </div>
                <p className={t.proposal}>
                  <strong>Proposal:</strong> {scenario.proposal}
                </p>
                <ol className={t.rules} aria-label="Rules checked">
                  {scenario.rules.map((rule, i) =>
                    i < shown ? (
                      <li key={rule.name} className={`${t.rule} ${t[`rule_${rule.outcome}`]}`}>
                        <span className={t.ruleMark} aria-hidden="true">
                          {rule.outcome === "na" ? (
                            <span className={t.naDash} />
                          ) : (
                            <svg viewBox="0 0 16 16">
                              <path d="m3.5 8.4 3 3 6-6.6" pathLength={1} className={t.tickPath} />
                            </svg>
                          )}
                        </span>
                        <span className={t.ruleName}>{rule.name}</span>
                        <span className={t.ruleWord}>{OUTCOME_WORD[rule.outcome]}</span>
                        {rule.reason && <span className={t.ruleWhy}>{rule.reason}</span>}
                      </li>
                    ) : null,
                  )}
                </ol>

                <div className={t.decision} aria-live="polite">
                  {decided && (
                    <p className={t.decisionLine}>
                      Decision: <span className={t.okChip}>Needs your OK</span>
                    </p>
                  )}
                  {phase === "approved" && (
                    <p className={t.result}>
                      <Check className={t.resultIcon} />
                      {scenario.approved}
                    </p>
                  )}
                  {phase === "declined" && <p className={t.result}>Left as it is.</p>}
                </div>

                <div className={t.guardActions}>
                  {phase === "decided" && (
                    <>
                      <button type="button" className={t.approve} ref={approveBtn} onClick={() => setPhase("approved")}>
                        Approve
                      </button>
                      <button type="button" className={t.notNow} onClick={() => setPhase("declined")}>
                        Not now
                      </button>
                    </>
                  )}
                  {phase !== "checking" && (
                    <button type="button" className={t.again} ref={again} onClick={reset}>
                      Start again
                    </button>
                  )}
                  {phase === "checking" && (
                    <span className={t.checking}>
                      Checking {Math.min(shown, scenario.rules.length)} of {scenario.rules.length}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className={t.base} aria-hidden="true">
        <span className={t.notch} />
      </div>
    </div>
  );
}
