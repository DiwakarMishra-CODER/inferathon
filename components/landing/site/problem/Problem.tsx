import type { CSSProperties } from "react";
import { ASSETS, type Asset } from "../assets";
import { ANCHORS, STORY } from "../content";
import { Art } from "../shared/Art";
import { Ticks } from "../shared/Brand";
import { ChevronDown, PlayFilled, WhatsApp } from "../shared/icons";
import { Badge, Label, Underlined } from "../shared/Text";
import l from "../landing.module.css";
import { BubbleTail, Dashed, ReadTicks, TruckFilled } from "./marks";
import s from "./problem.module.css";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

const pivot = (a: Asset): CSSProperties =>
  a.pivot ? { transformOrigin: `${((a.pivot.x / a.w) * 100).toFixed(2)}% ${((a.pivot.y / a.h) * 100).toFixed(2)}%` } : {};

/** The illustration box: the worried shopkeeper's rectangle, extended up to the thought bubble (mockup px). */
const BOX_X = ASSETS.worried.x;
const BOX_Y = ASSETS.thought.y;

/** Voice-note waveform, bar heights in mockup px; the first ones are "played". */
const WAVE = [14, 24, 34, 46, 28, 52, 36, 20, 42, 50, 30, 44, 24, 36, 26, 14];

/** Entrance order: the pile mounts up, one thing at a time, then the head fills (the thought bubble). */
const T = { person: 0, wa: 220, supplier: 330, bill: 440, voice: 550, calendar: 660, sticky: 720, thought: 860, end: 980 };

/**
 * Problem (Mockup 2): a shop's money promises are scattered across chats, voice notes, bills and memory.
 * Every note around the shopkeeper is real text. The objects arrive one after another as the section scrolls in,
 * so the pile reads as mounting mental load; then everything stays still and readable.
 * Dates follow the sample shop: 10 Dec 2026 is a Thursday, its short day, and rent is Rs 35,000.
 */
export function Problem() {
  return (
    <section id={ANCHORS.problem} className={s.problem} aria-labelledby="problem-title" data-observe="">
      <svg className={s.wave} viewBox="0 760 1672 181" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M0 834C150 802 300 818 470 872S760 945 1000 932 1380 860 1672 790V941H0Z" fill="var(--lp-sage)" />
      </svg>

      <div className={`${l.frame} ${s.frame}`}>
        <div className={s.copy}>
          <Badge className={s.badge} data-reveal="up">
            The Problem
          </Badge>
          <h2 id="problem-title" className={s.title} data-reveal="up" style={d(80)}>
            <span className={s.line}>Running a business</span> <span className={s.line}>shouldn’t mean</span>{" "}
            <span className={`${s.line} ${s.em}`}>remembering</span>{" "}
            <span className={`${s.line} ${s.em}`}>
              <Underlined draw="reveal" delay="650ms" lineClassName={s.emLine}>
                everything.
              </Underlined>
              <span className={s.titleTicks} aria-hidden="true" data-reveal="pop" style={d(900)}>
                <Ticks />
              </span>
            </span>
          </h2>
          <p className={s.lede} data-reveal="up" style={d(160)}>
            Payments, promises, bills, and supplier deadlines are scattered across chats, voice notes, and memory.
            That’s when things slip.
          </p>
        </div>

        <div className={s.blob} aria-hidden="true" data-reveal="fade" />

        <svg className={s.links} viewBox="0 0 1672 941" aria-hidden="true" focusable="false" data-reveal="fade" style={d(T.end)}>
          <Dashed d="M1146 252C1142 216 1118 192 1086 184" />
          <path d="M1093 178 1083 184 1093 191" fill="none" stroke="#b7a998" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <Dashed d="M1250 366C1258 318 1284 292 1326 282" />
          <Dashed d="M684 438C652 456 636 488 637 532" />
          <Dashed d="M1232 546C1256 520 1290 506 1338 504" />
        </svg>

        <div className={s.stage}>
          <div className={s.illus}>
            <div className={s.person} data-reveal="up" style={d(T.person)}>
              <Art
                asset={ASSETS.worried}
                alt="Illustration: the shopkeeper at his desk, chin in hand, looking worried."
                originX={BOX_X}
                originY={BOX_Y}
                className={s.layer}
                sizes="(min-width: 1180px) min(880px, 52.6vw), 92vw"
              />
              <Art asset={ASSETS.worriedEyes} alt="" originX={BOX_X} originY={BOX_Y} className={`${s.layer} ${s.eyes}`} style={pivot(ASSETS.worriedEyes)} data-loop="" />
            </div>
            <Art asset={ASSETS.thought} alt="" originX={BOX_X} originY={BOX_Y} className={`${s.layer} ${s.thought}`} data-reveal="pop" style={d(T.thought)} />
            <span className={`${s.tick} ${s.tickHead}`} aria-hidden="true" data-reveal="pop" style={d(T.thought + 60)}>
              <Ticks />
            </span>
            <Label className={s.label}>Illustration</Label>
          </div>

          <p id="problem-notes" className={l.srOnly}>
            What the shopkeeper has to remember
          </p>
          <ul className={s.notes} aria-labelledby="problem-notes">
            <li className={`${s.note} ${s.wa}`} data-reveal="up" style={d(T.wa)}>
              <span className={s.waGlyph} aria-hidden="true">
                <WhatsApp />
              </span>
              <p className={s.hand}>
                <span className={l.srOnly}>A customer on WhatsApp: </span>
                <span className={s.handLine}>Monday ko</span> <span className={s.handLine}>pakka payment.</span>
              </p>
              <p className={s.meta}>
                11:24 AM
                <ReadTicks className={s.read} />
              </p>
              <BubbleTail className={s.tail} fill="#eef3d9" stroke="#cfdab8" />
              <span className={`${s.tick} ${s.tickWa}`} aria-hidden="true">
                <Ticks />
              </span>
            </li>

            <li className={`${s.note} ${s.supplier}`} data-reveal="up" style={d(T.supplier)}>
              <TruckFilled className={s.truck} />
              <div className={s.supText}>
                <p className={s.supTitle}>Supplier</p>
                <p className={s.hand}>
                  <span className={s.handLine}>10 tareekh ko</span> <span className={s.handLine}>payment chahiye.</span>
                </p>
              </div>
              <p className={s.meta}>6:07 PM</p>
              <span className={`${s.tick} ${s.tickSup}`} aria-hidden="true">
                <Ticks />
              </span>
            </li>

            <li className={`${s.note} ${s.bill}`} data-reveal="up" style={d(T.bill)}>
              <div className={s.paper}>
                <p className={s.billTitle}>Bill</p>
                <dl className={s.billRows}>
                  <div>
                    <dt>Maida</dt>
                    <dd>₹2,400</dd>
                  </div>
                  <div>
                    <dt>Cheeni</dt>
                    <dd>₹1,800</dd>
                  </div>
                  <div className={s.billTotal}>
                    <dt>Total</dt>
                    <dd>
                      <span className={s.chip}>₹4,200</span>
                    </dd>
                  </div>
                </dl>
              </div>
              <span className={s.tape} aria-hidden="true" />
              <span className={`${s.tick} ${s.tickBill}`} aria-hidden="true">
                <Ticks />
              </span>
            </li>

            <li className={`${s.note} ${s.voice}`} data-reveal="up" style={d(T.voice)}>
              <span className={s.play} aria-hidden="true">
                <PlayFilled />
              </span>
              <span className={s.waveform} aria-hidden="true">
                {WAVE.map((h, i) => (
                  <span
                    key={i}
                    className={`${s.bar} ${i < 10 ? s.barOn : ""}`}
                    style={{ "--h": h, "--i": i } as CSSProperties}
                    data-loop=""
                  />
                ))}
              </span>
              <p className={s.voiceTime}>
                <span className={l.srOnly}>A voice note, </span>0:24
              </p>
              <BubbleTail className={`${s.tail} ${s.tailLeft}`} fill="#f2f5e2" stroke="#d3dcc3" />
              <span className={`${s.tick} ${s.tickVoice}`} aria-hidden="true">
                <Ticks />
              </span>
            </li>

            <li className={`${s.note} ${s.calendar}`} data-reveal="up" style={d(T.calendar)}>
              <span className={s.rings} aria-hidden="true">
                <span />
                <span />
              </span>
              <p className={s.calDay}>
                <span className={l.srOnly}>Calendar: </span>Thu
              </p>
              <p className={s.calDate}>
                <span className={s.calNum}>10</span>
                <svg className={s.circle} viewBox="0 0 100 70" aria-hidden="true" focusable="false">
                  <path
                    d="M60 6C33 2 8 14 6 34c-2 20 22 31 48 29 25-2 42-15 40-32C92 15 74 6 52 7"
                    fill="none"
                    stroke="var(--lp-orange)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    pathLength={1}
                    data-draw=""
                    style={d(T.calendar + 380)}
                  />
                </svg>
                <span className={l.srOnly}> Dec, the short day</span>
              </p>
              <span className={s.curl} aria-hidden="true" />
              <span className={`${s.tick} ${s.tickCal}`} aria-hidden="true">
                <Ticks />
              </span>
            </li>

            <li className={`${s.note} ${s.sticky}`} data-reveal="up" style={d(T.sticky)}>
              <span className={s.pin} aria-hidden="true" />
              <p className={s.stickyText}>
                <span className={s.handLine}>Rent due</span>{" "}
                <span className={s.stickyAmount}>
                  {STORY.rent}
                  <svg className={s.stickyLine} viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                    <path
                      d="M3 6.5C30 3.5 70 3 117 4.5"
                      fill="none"
                      stroke="var(--lp-orange)"
                      strokeWidth="3.4"
                      strokeLinecap="round"
                      pathLength={1}
                      data-draw=""
                      style={d(T.sticky + 420)}
                    />
                  </svg>
                </span>
              </p>
            </li>
          </ul>
        </div>

        <Art asset={ASSETS.leafRight} alt="" className={s.leaf} sizes="(min-width: 1180px) 157px, 90px" />

        <a className={s.more} href={`#${ANCHORS.how}`} data-reveal="up" style={d(T.end)}>
          <ChevronDown className={s.moreIcon} />
          <span>See how tmrw keeps it all in one place</span>
        </a>
      </div>
    </section>
  );
}
