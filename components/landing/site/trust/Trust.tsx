import type { CSSProperties, ReactNode } from "react";
import { LINKS } from "../content";
import { SuperlinkedLogo } from "../shared/Brand";
import { Calculator, Database, Hand, Network, Search, ShieldCheck } from "../shared/icons";
import { Badge, Label, Underlined } from "../shared/Text";
import { GuardLaptop } from "./GuardLaptop";
import s from "../landing.module.css";
import t from "./trust.module.css";

const POINTS: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <ShieldCheck />,
    title: "Margin Guard",
    text: "Checks every action against 9 rules, from your minimum balance to the customer's consent.",
  },
  { icon: <Hand />, title: "You\u2019re in Control", text: "Nothing that moves money happens without your tap." },
  { icon: <Calculator />, title: "Financially Accurate", text: "Every amount and date is worked out by code, never by AI." },
];

const SIE_JOBS: { icon: ReactNode; text: string }[] = [
  { icon: <Database />, text: "Reads chats, voice notes and bills" },
  { icon: <Search />, text: "Finds earlier messages that back a promise" },
  { icon: <Network />, text: "Links a vague promise to the right order" },
];

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * 5. Trust (Mockup 5): the Margin Guard, the owner's tap and code-only money, beside a laptop whose screen is real
 * HTML. Its buttons play an illustration of a proposal passing the Guard (GuardLaptop, the only client part).
 * The strip at the bottom names what Superlinked's models do for the agent.
 */
export function Trust() {
  return (
    <section id="trust" className={t.section} aria-labelledby="trust-title" data-observe="">
      <div className={`${s.frame} ${t.frame}`}>
        <header className={t.head}>
          <Badge icon={<ShieldCheck />} className={t.badge} data-reveal="up">
            Trusted and reliable
          </Badge>
          <h2 id="trust-title" className={t.title} data-reveal="up" style={d(80)}>
            Smart, but always in your{" "}
            <Underlined tone="orange" className={t.em} delay="550ms">
              control.
            </Underlined>
          </h2>
          <p className={t.sub} data-reveal="up" style={d(160)}>
            Intelligent automation with financial accuracy, safeguards and your final approval.
          </p>
        </header>

        <div className={t.body}>
          <figure className={t.device} data-reveal="up" style={d(200)}>
            <GuardLaptop />
            <figcaption className={t.caption}>
              <Label>Illustration - sample shop</Label>
            </figcaption>
          </figure>

          <ul className={t.points}>
            {POINTS.map((p, i) => (
              <li key={p.title} className={t.point} data-reveal="left" style={d(320 + i * 110)}>
                <span className={t.pointTile} aria-hidden="true">
                  {p.icon}
                </span>
                <span className={t.pointText}>
                  <span className={t.pointTitle}>{p.title}</span>
                  <span className={t.pointBody}>{p.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className={t.strip} data-reveal="fade" style={d(560)}>
          <p className={t.powered}>
            <span>Powered by</span>
            <a className={t.slLink} href={LINKS.superlinked} target="_blank" rel="noopener noreferrer" aria-label="Superlinked (opens in a new tab)">
              <SuperlinkedLogo className={t.slLogo} title="" />
            </a>
          </p>
          <ul className={t.jobs} aria-label="What Superlinked's models do for tmrw">
            {SIE_JOBS.map((job) => (
              <li key={job.text} className={t.job}>
                <span className={t.jobIcon} aria-hidden="true">
                  {job.icon}
                </span>
                <span>{job.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
