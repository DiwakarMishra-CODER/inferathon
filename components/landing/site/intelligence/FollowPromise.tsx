"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { STORY } from "../content";
import { SuperlinkedLogo } from "../shared/Brand";
import { Check, Refresh, WhatsApp } from "../shared/icons";
import { Label } from "../shared/Text";
import { Eye } from "./icons";
import s from "./intelligence.module.css";

/**
 * "Follow one promise": an illustrated storyboard of the sample shop (Chashni Sweets), four steps in a row.
 * Read (Superlinked SIE) -> Remember (Promise Memory) -> Impact (code) -> Plan (code, then the owner's OK).
 * The owner can flip the outcome (payment arrives / payment missed) and replay it. Every number is a STORY constant
 * from content.ts; nothing is computed or fetched here, and no model is called.
 */

type Scenario = "arrives" | "missed";

/** The promise's day: "Monday" read from the message, Thu 3 Dec 2026 being the demo's today. */
const PROMISE_DAY = "Mon 7 Dec";
const MESSAGE = "Baaki 23,000 Monday ko bhej denge";

/** Stage n shows everything up to n. Arrives ends at 4, missed at 7 (ask, refusal, plan again, waiting). */
const FINAL: Record<Scenario, number> = { arrives: 4, missed: 7 };
/** Time before each stage appears, in ms (index = stage). */
const STEP_MS = [0, 0, 620, 620, 650, 950, 900, 700];

const OPTIONS: { id: Scenario; label: string }[] = [
  { id: "arrives", label: "Payment arrives" },
  { id: "missed", label: "Payment missed" },
];

const SUMMARY: Record<Scenario, string> = {
  arrives: `Payment arrives. ${STORY.shortDay}: covered, ${STORY.spareIfPaid} above your ${STORY.minimum} minimum. Nothing to do; tmrw keeps watching.`,
  missed: `Payment missed. ${STORY.shortDay}: ${STORY.belowMinimum} below your ${STORY.minimum} minimum; your cushion drops to ${STORY.cushionIfMissed}. The dairy said no to a later date, so tmrw plans again: remind ${STORY.customerShort} for ${STORY.stillPromised}, or a ${STORY.loan} gap loan. Waiting for your OK.`,
};

export function FollowPromise() {
  const [scenario, setScenario] = useState<Scenario>("missed");
  // Server render and no-JS: the whole story is visible. Motion hides it only until it scrolls into view.
  const [stage, setStage] = useState<number>(FINAL.missed);
  const [announce, setAnnounce] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const reduced = useRef(false);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const play = useCallback((from: number, scen: Scenario) => {
    clear();
    const end = FINAL[scen];
    if (reduced.current) {
      setStage(end);
      return;
    }
    setStage(from);
    let at = 0;
    for (let k = from + 1; k <= end; k++) {
      at += STEP_MS[k] ?? 650;
      const target = k;
      timers.current.push(window.setTimeout(() => setStage(target), at));
    }
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = mq.matches;
    const onChange = () => {
      reduced.current = mq.matches;
    };
    mq.addEventListener("change", onChange);
    if (reduced.current) return () => mq.removeEventListener("change", onChange);

    const r = el.getBoundingClientRect();
    const visible = r.top < window.innerHeight * 0.8 && r.bottom > 0;
    let io: IntersectionObserver | null = null;
    if (!visible) {
      // Below the fold: wait, hidden, then tell the story once as it comes into view.
      setStage(0);
      io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            io?.disconnect();
            play(0, "missed");
          }
        },
        { threshold: 0.3 },
      );
      io.observe(el);
    }
    return () => {
      io?.disconnect();
      clear();
      mq.removeEventListener("change", onChange);
    };
  }, [play]);

  const choose = (next: Scenario) => {
    if (next === scenario) return;
    setScenario(next);
    setAnnounce(SUMMARY[next]);
    play(Math.min(stage, 2), next);
  };

  const onRadioKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? OPTIONS.length - 1 : (i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + OPTIONS.length) % OPTIONS.length;
    choose(OPTIONS[j].id);
    radios.current[j]?.focus();
  };

  const on = (n: number) => (stage >= n ? "on" : "off");
  const missed = scenario === "missed";

  return (
    <div ref={rootRef} className={s.story} data-scenario={scenario}>
      <div className={s.storyHead}>
        <div className={s.storyIntro}>
          <Label className={s.storyLabel}>Illustration - sample shop, no live model calls</Label>
          <h3 className={s.storyTitle}>Follow one promise</h3>
          <p className={s.storyLede}>
            {STORY.customer} owe {STORY.promised} for a mithai order. One WhatsApp line, from reading to a plan.
          </p>
        </div>
        <div className={s.storyControls}>
          <div className={s.seg} role="radiogroup" aria-label="What happens on Monday">
            {OPTIONS.map((o, i) => (
              <button
                key={o.id}
                ref={(b) => {
                  radios.current[i] = b;
                }}
                type="button"
                role="radio"
                aria-checked={scenario === o.id}
                tabIndex={scenario === o.id ? 0 : -1}
                className={s.segBtn}
                onClick={() => choose(o.id)}
                onKeyDown={(e) => onRadioKey(e, i)}
              >
                {o.label}
              </button>
            ))}
          </div>
          <button type="button" className={s.replay} onClick={() => play(0, scenario)}>
            <Refresh className={s.replayIcon} />
            Replay
          </button>
        </div>
      </div>

      <ol className={s.steps}>
        {/* 1 Read */}
        <li className={s.step} data-state={on(1)}>
          <p className={s.stepHead}>
            <span className={s.stepNo}>1</span>
            <span className={s.stepName}>Read</span>
            <span className={s.stepBy}>
              <span aria-hidden="true">
                <SuperlinkedLogo markOnly className={s.stepMark} />
              </span>
              Superlinked SIE
            </span>
          </p>
          <div className={s.bubble}>
            <p className={s.bubbleFrom}>
              <WhatsApp className={s.bubbleWa} />
              {STORY.customer}
            </p>
            <p className={s.bubbleText} lang="hi-Latn">
              &ldquo;{MESSAGE}&rdquo;
            </p>
          </div>
          <dl className={s.facts}>
            <div className={s.fact}>
              <dt>
                Sorted as <span className={s.factModel}>GLiNER2.5-Decide</span>
              </dt>
              <dd>
                <span className={s.chip}>Promise to pay</span>
              </dd>
            </div>
            <div className={s.fact}>
              <dt>Read by code from the message</dt>
              <dd>
                <strong>{STORY.stillPromised}</strong> - {PROMISE_DAY}
              </dd>
            </div>
          </dl>
        </li>

        {/* 2 Remember */}
        <li className={s.step} data-state={on(2)}>
          <p className={s.stepHead}>
            <span className={s.stepNo}>2</span>
            <span className={s.stepName}>Remember</span>
            <span className={s.stepBy}>Promise Memory</span>
          </p>
          <dl className={s.ledger}>
            <div className={s.ledgerRow}>
              <dt>Promised</dt>
              <dd>{STORY.promised}</dd>
            </div>
            <div className={s.ledgerRow}>
              <dt>Received</dt>
              <dd>{STORY.received}</dd>
            </div>
            <div className={`${s.ledgerRow} ${s.ledgerDue}`}>
              <dt>Still promised</dt>
              <dd>
                {STORY.stillPromised} <span className={s.ledgerDay}>due {PROMISE_DAY}</span>
              </dd>
            </div>
          </dl>
          <div className={s.meter} aria-hidden="true">
            <span className={s.meterFill} />
          </div>
          <p className={s.stepNote}>A promise never changes what is owed.</p>
        </li>

        {/* 3 Impact */}
        <li className={s.step} data-state={on(3)}>
          <p className={s.stepHead}>
            <span className={s.stepNo}>3</span>
            <span className={s.stepName}>Impact</span>
            <span className={s.stepBy}>worked out in code</span>
          </p>
          <p className={s.dueLine}>
            <strong>{STORY.shortDay}</strong>: rent {STORY.rent} + milk {STORY.milk} = {STORY.due} due
          </p>
          <div className={s.gauge} aria-hidden="true">
            <span className={s.gaugeBar} />
            <span className={s.gaugeMin}>
              <span className={s.gaugeMinText}>{STORY.minimum} minimum</span>
            </span>
          </div>
          <div className={s.swap}>
            <div className={s.swapItem} data-active={!missed} aria-hidden={missed}>
              <p className={`${s.status} ${s.statusOk}`}>
                <Check className={s.statusIcon} />
                Covered
              </p>
              <p className={s.outcome}>
                {STORY.shortDay}: {STORY.spareIfPaid} above your {STORY.minimum} minimum.
              </p>
            </div>
            <div className={s.swapItem} data-active={missed} aria-hidden={!missed}>
              <p className={`${s.status} ${s.statusLow}`}>
                <span className={s.statusBang} aria-hidden="true" />
                Below your minimum
              </p>
              <p className={s.outcome}>
                {STORY.shortDay}: {STORY.belowMinimum} below your {STORY.minimum} minimum. You can still pay rent and milk;
                your cushion drops to {STORY.cushionIfMissed}.
              </p>
            </div>
          </div>
        </li>

        {/* 4 Plan */}
        <li className={s.step} data-state={on(4)}>
          <p className={s.stepHead}>
            <span className={s.stepNo}>4</span>
            <span className={s.stepName}>Plan</span>
            <span className={s.stepBy}>you decide</span>
          </p>
          <div className={s.swap}>
            <div className={s.swapItem} data-active={!missed} aria-hidden={missed}>
              <p className={s.calm}>
                <Eye className={s.calmIcon} />
                <span>
                  <strong>Nothing to do.</strong> tmrw keeps watching.
                  <span className={s.calmSub}>
                    When {STORY.stillPromised} shows in the UPI records, the promise is marked kept.
                  </span>
                </span>
              </p>
            </div>
            <div className={s.swapItem} data-active={missed} aria-hidden={!missed}>
              <ol className={s.plan}>
                <li className={`${s.planItem} ${s.planAsk}`} data-state={on(4)} data-refused={stage >= 5}>
                  <span className={s.planText}>
                    Ask {STORY.dairy} to take the {STORY.milk} on {STORY.movedTo}
                  </span>
                </li>
                <li className={s.reply} data-state={on(5)}>
                  <span className={s.replyText} lang="hi-Latn">
                    Dairy: &ldquo;is baar nahi ho payega&rdquo;
                  </span>
                  <Label className={s.mini}>Simulated</Label>
                </li>
                <li className={`${s.planItem} ${s.planNew}`} data-state={on(6)}>
                  <span className={s.planAgain}>Plans again</span>
                  <span className={s.planText}>
                    Remind {STORY.customerShort} for {STORY.stillPromised} (they agreed to reminders)
                  </span>
                  <span className={s.planOr}>
                    or a {STORY.loan} gap loan, {STORY.loanBack} back on {STORY.movedTo} <Label className={s.mini}>Simulated</Label>
                  </span>
                </li>
                <li className={s.waiting} data-state={on(7)}>
                  <span className={s.waitDot} aria-hidden="true" />
                  Waiting for your OK
                </li>
              </ol>
            </div>
          </div>
        </li>
      </ol>

      <p className={s.srOnly} aria-live="polite">
        {announce}
      </p>
      <p className={s.models}>
        <span aria-hidden="true">
          <SuperlinkedLogo markOnly className={s.modelsMark} />
        </span>
        <span>
          The eight Superlinked SIE models in tmrw: Whisper large-v3-turbo (voice notes), LightOnOCR (bill photos), Qwen3.5
          (Hinglish to English), GLiNER2.5-Decide (sorting), gliner2 (details), Qwen3-Reranker (which order),
          Qwen3-Embedding (earlier messages) and pii-redact (privacy shield). Code decides every amount and day.
        </span>
      </p>
    </div>
  );
}
