import type { CSSProperties, ReactNode } from "react";
import { ASSETS, type Asset } from "../assets";
import { ANCHORS, LINKS, STORY } from "../content";
import { Art } from "../shared/Art";
import { Ticks } from "../shared/Brand";
import { LandingButton } from "../shared/Button";
import { Bars, Calendar, ChatDots, Check, ChevronRight, Coins, Route, ShieldCheck } from "../shared/icons";
import { Badge, Label, Underlined } from "../shared/Text";
import l from "../landing.module.css";
import s from "./hero.module.css";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/** A layer's pivot as a percentage transform-origin, so the same rule works at every size. */
const pivot = (a: Asset): CSSProperties =>
  a.pivot ? { transformOrigin: `${((a.pivot.x / a.w) * 100).toFixed(2)}% ${((a.pivot.y / a.h) * 100).toFixed(2)}%` } : {};

/**
 * The visual box: the mockup rectangle x 640, y 60, 1032 x 740 (hero.module.css uses the same numbers). Every layer,
 * card and the arc are placed relative to it, so the composition holds when the box scales on tablets.
 */
const BOX_X = 640;
const BOX_Y = 60;

const STRIP: { icon: ReactNode; top: string; bottom: string }[] = [
  { icon: <ChatDots />, top: "Remembers", bottom: "what you promised" },
  { icon: <Bars />, top: "Predicts", bottom: "cash flow & risks" },
  { icon: <Route />, top: "Suggests", bottom: "recovery options" },
  { icon: <ShieldCheck />, top: "Acts safely", bottom: "with your OK" },
];

/**
 * Hero (Mockup 1): the promise, the payment and the next move, around Chashni Sweets' counter.
 * The page's only h1. The load sequence is pure CSS (data-intro + --d): copy first, then the shop and the robot,
 * then the three cards in story order with the arc drawing between them. Nothing waits for JavaScript.
 */
export function Hero() {
  return (
    <section id={ANCHORS.top} className={s.hero} aria-labelledby="top-title" data-observe="">
      <div className={`${l.frame} ${s.frame}`}>
        <div className={s.copy}>
          <Badge className={s.badge} icon={<Ticks />} data-intro="up" style={d(80)}>
            The Business Promise Agent
          </Badge>
          <h1 id="top-title" className={s.title}>
            <span className={s.line} data-intro="up" style={d(160)}>
              From promises
            </span>{" "}
            <span className={s.line} data-intro="up" style={d(280)}>
              <Underlined draw="intro" delay="720ms" className={s.em} lineClassName={s.emLine}>
                to action.
              </Underlined>
            </span>
          </h1>
          <p className={s.lede} data-intro="fade" style={d(480)}>
            <span className={s.pl}>An AI partner for Indian businesses that remembers</span>{" "}
            <span className={s.pl}>commitments, checks what gets paid, predicts risks,</span>{" "}
            <span className={s.pl}>and suggests the next best move, with your approval.</span>
          </p>
          <div className={s.ctas}>
            <LandingButton href={LINKS.demo} icon="arrow" className={`${s.cta} ${s.ctaPrimary}`} data-intro="up" style={d(620)}>
              Try tmrw now
            </LandingButton>
            <LandingButton href={`#${ANCHORS.how}`} variant="ghost" icon="play" className={`${s.cta} ${s.ctaGhost}`} data-intro="up" style={d(700)}>
              See how it works
            </LandingButton>
          </div>
        </div>

        <div className={s.visual}>
          <div className={s.glow} aria-hidden="true" data-intro="fade" style={d(300)} />

          <div className={s.art}>
            <div className={s.robot} data-intro="pop" style={d(820)}>
              <Art asset={ASSETS.heroRobot} alt="" originX={BOX_X} originY={BOX_Y} className={s.layer} />
              <Art asset={ASSETS.heroRobotArm} alt="" originX={BOX_X} originY={BOX_Y} className={`${s.layer} ${s.arm}`} style={pivot(ASSETS.heroRobotArm)} data-loop="" />
              <Art asset={ASSETS.heroRobotEyes} alt="" originX={BOX_X} originY={BOX_Y} className={`${s.layer} ${s.eyes}`} style={pivot(ASSETS.heroRobotEyes)} data-loop="" />
            </div>
            <Art
              asset={ASSETS.heroScene}
              alt={`Illustration: the owner of ${STORY.shop}, a sample sweet shop, smiling at a laptop on the counter while tmrw's small robot waves beside it.`}
              originX={BOX_X}
              originY={BOX_Y}
              className={`${s.layer} ${s.scene}`}
              preload
              sizes="(min-width: 1180px) min(1032px, 61.7vw), (min-width: 720px) 90vw, 100vw"
              data-intro="up"
              style={d(260)}
            />
            <span className={s.ticks} aria-hidden="true" data-intro="pop" style={d(1150)}>
              <span className={s.ticksPulse} data-loop="">
                <Ticks className={s.ticksSvg} />
              </span>
            </span>
          </div>

          <svg className={s.arc} viewBox={`${BOX_X} ${BOX_Y} 1032 740`} aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="hero-arc" gradientUnits="userSpaceOnUse" x1="0" y1="200" x2="0" y2="560">
                <stop offset="0" stopColor="var(--lp-orange)" stopOpacity="0.55" />
                <stop offset="0.7" stopColor="var(--lp-orange)" stopOpacity="0.5" />
                <stop offset="1" stopColor="var(--lp-orange)" stopOpacity="0" />
              </linearGradient>
              <radialGradient id="hero-dot">
                <stop offset="0" stopColor="#ffb54d" stopOpacity="0.55" />
                <stop offset="1" stopColor="#ffb54d" stopOpacity="0" />
              </radialGradient>
            </defs>
            <path
              d="M882 207A222 222 0 0 0 770 545"
              fill="none"
              stroke="url(#hero-arc)"
              strokeWidth="2"
              strokeLinecap="round"
              pathLength={1}
              data-intro="draw"
              style={d(1040)}
            />
            {[
              [882, 207, 1000],
              [768, 312, 1150],
              [736, 445, 1300],
            ].map(([cx, cy, ms]) => (
              <g key={`${cx}`} className={s.dot} data-intro="pop" style={d(ms)}>
                <circle cx={cx} cy={cy} r="15" fill="url(#hero-dot)" />
                <circle cx={cx} cy={cy} r="6.5" fill="#fff" stroke="#ffd49a" strokeWidth="1.5" />
              </g>
            ))}
          </svg>

          <Label className={s.sample}>Sample shop</Label>

          <ol className={s.cards} aria-label={`How one promise moves at ${STORY.shop}, a sample shop`}>
            <li className={`${s.card} ${s.promise}`} data-intro="right" style={d(1000)}>
              <span className={`${s.icon} ${s.iconCheck}`} aria-hidden="true">
                <Check />
              </span>
              <p className={s.cardText}>
                <span className={s.cardTitle}>Promise</span>
                <span className={s.cardBody}>
                  {STORY.promised} from {STORY.customerShort}
                </span>
              </p>
            </li>
            <li className={`${s.card} ${s.payment}`} data-intro="right" style={d(1150)}>
              <span className={`${s.icon} ${s.iconCoins}`} aria-hidden="true">
                <Coins />
              </span>
              <p className={s.cardText}>
                <span className={s.cardTitle}>Payment</span>
                <span className={s.cardBody}>{STORY.received} received</span>
              </p>
            </li>
            <li className={s.nextItem} data-intro="right" style={d(1300)}>
              <a className={`${s.card} ${s.next}`} href={`#${ANCHORS.how}`} aria-label="See how tmrw plans the next action">
                <span className={`${s.icon} ${s.iconCal}`} aria-hidden="true">
                  <Calendar />
                </span>
                <span className={s.cardText}>
                  <span className={s.cardTitle}>Next Action</span>
                  <span className={s.cardBody}>
                    <span className={s.keep}>Ask {STORY.dairy}</span> <span className={s.keep}>for 2 more days?</span>
                  </span>
                </span>
                <ChevronRight className={s.chev} />
              </a>
            </li>
          </ol>
        </div>

        <ul className={s.strip} data-intro="up" style={d(900)}>
          {STRIP.map((f) => (
            <li key={f.top} className={s.feature}>
              <span className={s.featureIcon} aria-hidden="true">
                {f.icon}
              </span>
              <span className={s.featureText}>
                <span>{f.top}</span> <span>{f.bottom}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
