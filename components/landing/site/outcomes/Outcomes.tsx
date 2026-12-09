import type { CSSProperties, ReactNode } from "react";
import { ACCURACY, LINKS } from "../content";
import { Bars, Bell, CalendarCheck, Layers, Refresh } from "../shared/icons";
import { Badge, Underlined } from "../shared/Text";
import s from "../landing.module.css";
import o from "./outcomes.module.css";

const OUTCOMES: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <CalendarCheck />, title: "Every promise remembered", text: "Each order, part payment and follow-up stays on record." },
  { icon: <Bell />, title: "Risks seen early", text: "The short day shows up days before it arrives." },
  { icon: <Bars />, title: "Money in and out, day by day", text: "A 30-day plan built from your own payments." },
  { icon: <Refresh />, title: "Adapts when plans change", text: "When a promise slips, tmrw suggests the next fix." },
];

/** Measured on the practice set (evals/inbox/results/practice.md): no invented percentages. */
const STATS = [
  { value: ACCURACY.fullyRight, label: `messages read fully right (plain Gemini: ${ACCURACY.geminiFullyRight.split(" ")[0]})` },
  { value: ACCURACY.wentAheadWrong, label: `times it went ahead and was wrong (plain Gemini: ${ACCURACY.geminiWentAheadWrong})` },
  { value: ACCURACY.guardRules, label: "Guard rules checked before any money moves" },
];

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * 6. Outcomes (Mockup 6). The mockup's "40% / 30% / 50%" were invented; the dark bar shows the measured practice-set
 * result instead, labelled as such, with a link to the full results.
 */
export function Outcomes() {
  const practiceSize = ACCURACY.fullyRight.split(" of ")[1];
  return (
    <section id="outcomes" className={o.section} aria-labelledby="outcomes-title" data-observe="">
      <div className={`${s.frame} ${o.frame}`}>
        <header className={o.head}>
          <Badge icon={<Layers />} className={o.badge} data-reveal="up">
            What changes for your business
          </Badge>
          <h2 id="outcomes-title" className={o.title} data-reveal="up" style={d(80)}>
            The outcomes that{" "}
            <Underlined tone="orange" className={o.em} delay="550ms">
              matter.
            </Underlined>
          </h2>
          <p className={o.sub} data-reveal="up" style={d(160)}>
            Fewer things to remember, fewer surprises, and you decide every move.
          </p>
        </header>

        <ul className={o.cards}>
          {OUTCOMES.map((c, i) => (
            <li key={c.title} className={o.card} data-reveal="up" style={d(220 + i * 100)}>
              <span className={o.tile} aria-hidden="true">
                {c.icon}
              </span>
              <h3 className={o.cardTitle}>{c.title}</h3>
              <p className={o.cardText}>{c.text}</p>
            </li>
          ))}
        </ul>

        <div className={o.bar} data-reveal="up" style={d(420)}>
          <div className={o.barLead}>
            <Bars className={o.barIcon} />
            <p className={o.barText}>
              <span className={o.barTitle}>Measured, not claimed</span>
              <span className={o.barSub}>Practice set: {practiceSize} shop messages</span>
            </p>
          </div>
          <ul className={o.stats}>
            {STATS.map((st, i) => (
              <li key={st.label} className={o.stat}>
                <span className={o.statValue} data-reveal="pop" style={d(600 + i * 110)}>
                  {st.value}
                </span>
                <span className={o.statLabel}>{st.label}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className={o.note} data-reveal="fade" style={d(700)}>
          The agent was tuned on these {practiceSize} messages, so they show what it can do.{" "}
          <a href={LINKS.accuracy} target="_blank" rel="noopener noreferrer" className={o.noteLink}>
            See the results
            <span className={s.srOnly}> (opens in a new tab)</span>
          </a>
        </p>
      </div>
    </section>
  );
}
