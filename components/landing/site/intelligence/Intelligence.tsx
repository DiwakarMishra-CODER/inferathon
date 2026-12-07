import type { CSSProperties, ReactNode } from "react";
import { ASSETS } from "../assets";
import f from "../landing.module.css";
import { Art } from "../shared/Art";
import { SuperlinkedLogo, Ticks } from "../shared/Brand";
import {
  Bars,
  Calendar,
  CalendarCheck,
  Check,
  Database,
  Document,
  Layers,
  Mic,
  Network,
  Refresh,
  Route,
  Search,
  Target,
  TrendUp,
  WhatsApp,
} from "../shared/icons";
import { Badge, Label, Underlined } from "../shared/Text";
import { FollowPromise } from "./FollowPromise";
import { Rank, Waveform } from "./icons";
import s from "./intelligence.module.css";

/**
 * Section 3 (Mockup 3): the intelligence engine. Left, what reaches the shop (a WhatsApp line, a bill, a voice note);
 * centre, Superlinked SIE reading and finding; right, what tmrw works out in code. Below the mockup composition, an
 * interactive storyboard follows one promise both ways. Everything here is an illustration of the sample shop: no
 * model is called from the landing page.
 *
 * Motion (CSS only, keyed on data-inview of the engine group): inputs slide in, dots run along the wires into the
 * panel, the panel's border turns solid and its four columns light up, the robot points, then dots fan out and the
 * four results light up in order. A slow idle pulse repeats while the section is on screen (data-loop).
 */

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/** Wires in mockup pixels (the engine group's viewBox starts at mockup y 240). */
const IN_WIRES = [
  "M573 345H588Q605 345 605 362V478Q605 495 622 495H634",
  "M573 482C592 482 598 495 618 495H634",
  "M573 607H588Q605 607 605 590V512Q605 495 622 495H634",
];
const OUT_WIRES = [
  "M1107 483Q1147 483 1147 455V345Q1147 324 1168 324H1183",
  "M1107 483Q1147 483 1147 455Q1147 425 1168 425H1183",
  "M1107 483Q1147 483 1147 505Q1147 527 1168 527H1183",
  "M1107 483Q1147 483 1147 511V607Q1147 628 1168 628H1183",
];
const OUT_ENDS = [324, 425, 527, 628];

const CAPS: { icon: ReactNode; name: ReactNode; model: ReactNode }[] = [
  {
    icon: <Network className={s.capIcon} />,
    name: (
      <>
        Multimodal <br className={s.capBr} />
        understanding
      </>
    ),
    model: (
      <>
        Whisper, <br className={s.capBr} />
        LightOnOCR
      </>
    ),
  },
  {
    icon: <Database className={s.capIcon} />,
    name: (
      <>
        Semantic <br className={s.capBr} />
        embeddings
      </>
    ),
    model: (
      <>
        Qwen3-<br className={s.capBr} />
        Embedding
      </>
    ),
  },
  {
    icon: <Search className={s.capIcon} />,
    name: (
      <>
        Evidence <br className={s.capBr} />
        retrieval
      </>
    ),
    model: (
      <>
        Past messages <br className={s.capBr} />
        as proof
      </>
    ),
  },
  {
    icon: <Rank className={s.capIcon} />,
    name: (
      <>
        Reranking <br className={s.capBr} />
        <span className={s.capSoft}>which order</span>
      </>
    ),
    model: (
      <>
        Qwen3-<br className={s.capBr} />
        Reranker
      </>
    ),
  },
];

const OUTPUTS: { cls: string; tile: string; icon: ReactNode; title: string; body: string; check?: boolean }[] = [
  {
    cls: s.out1,
    tile: s.tileSage,
    icon: <Calendar className={s.outIcon} />,
    title: "Promise Memory",
    body: "Remembers past orders & payments",
    check: true,
  },
  { cls: s.out2, tile: s.tileCream, icon: <Bars className={`${s.outIcon} ${s.iconOrange}`} />, title: "Predicts Impact", body: "Shows cash flow & risks early" },
  { cls: s.out3, tile: s.tileSage, icon: <Route className={s.outIcon} />, title: "Smart Recovery", body: "Suggests the best next action" },
  {
    cls: s.out4,
    tile: s.tileCream,
    icon: <Refresh className={`${s.outIcon} ${s.iconOrange}`} />,
    title: "Replans Automatically",
    body: "Adjusts supplier & payment plans",
  },
];

const STRIP: { icon: ReactNode; tile: string; a: string; b: string }[] = [
  { icon: <Target />, tile: s.stripGreen, a: "Understand", b: "your business" },
  { icon: <Layers />, tile: s.stripOrange, a: "Find the right", b: "context instantly" },
  { icon: <TrendUp />, tile: s.stripGreen, a: "Predict what", b: "happens next" },
  { icon: <CalendarCheck />, tile: s.stripOrange, a: "Take action", b: "with confidence" },
];

export function Intelligence() {
  return (
    <section id="how-it-works" aria-labelledby="how-it-works-title" data-observe="" className={s.section}>
      <div className={`${f.frame} ${s.stage}`}>
        <Art asset={ASSETS.leafTopLeft} alt="" className={s.leaf} />
        <Art asset={ASSETS.phoneShop} alt="" className={s.shop} data-reveal="fade" />

        <header className={s.head}>
          <Badge className={s.badge} data-reveal="up">
            The Intelligence Engine
          </Badge>
          <h2 id="how-it-works-title" className={s.title} data-reveal="up" style={d(80)}>
            From everyday conversations to{" "}
            <span className={s.titleEnd}>
              <Underlined tone="green" delay="650ms">
                intelligent actions.
              </Underlined>
              <Ticks className={s.titleTicks} draw="reveal" style={d(900)} />
            </span>
          </h2>
          <p className={s.sub} data-reveal="up" style={d(160)}>
            tmrw understands your business context, remembers commitments and plans the right next step,{" "}
            <br className={s.subBr} />
            with reading powered by <strong className={s.subBrand}>Superlinked</strong>.
          </p>
        </header>

        <div className={s.engine} data-observe="">
          {/* What comes in */}
          <div className={s.inputs}>
            <h3 className={`${s.tag} ${s.tagIn}`} data-reveal="fade">
              What comes in
            </h3>
            <ul className={s.inList}>
              <li className={`${s.card} ${s.in1}`} data-reveal="left" style={d(0)}>
                <span className={`${s.tile} ${s.tileWa}`} aria-hidden="true">
                  <WhatsApp className={s.tileIcon} />
                </span>
                <div className={s.cardText}>
                  <h4 className={s.cardTitle}>Chat Messages</h4>
                  <p className={s.cardBody}>&ldquo;20 kg peda, payment Monday ko.&rdquo;</p>
                </div>
              </li>
              <li className={`${s.card} ${s.in2}`} data-reveal="left" style={d(110)}>
                <span className={`${s.tile} ${s.tileOrange}`} aria-hidden="true">
                  <Document className={s.tileIcon} />
                </span>
                <div className={s.cardText}>
                  <h4 className={s.cardTitle}>Bills &amp; Invoices</h4>
                  <p className={s.cardBody}>
                    Ghee Shakkar Traders <br className={s.capBr} />
                    bill - ₹42,000
                  </p>
                </div>
              </li>
              <li className={`${s.card} ${s.in3}`} data-reveal="left" style={d(220)}>
                <span className={`${s.tile} ${s.tileLilac}`} aria-hidden="true">
                  <Mic className={s.tileIcon} />
                </span>
                <div className={s.cardText}>
                  <h4 className={s.cardTitle}>Voice Notes</h4>
                  <p className={s.voice}>
                    <Waveform className={s.wave} barClassName={s.waveBar} />
                    <span className={s.voiceTime}>
                      <span className={f.srOnly}>A voice note, </span>0:14
                    </span>
                  </p>
                </div>
              </li>
            </ul>
          </div>

          {/* Desktop wires: three inputs merge into the panel, the panel fans out to four results. */}
          <svg className={s.wires} viewBox="0 240 1672 470" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <g className={s.wireIn}>
              {IN_WIRES.map((p, i) => (
                <path key={p} d={p} pathLength={1} data-draw="" style={d(200 + i * 60)} />
              ))}
              <path d="M627 487.5L635 495L627 502.5" pathLength={1} data-draw="" style={d(800)} />
            </g>
            <g className={s.wireOut}>
              {OUT_WIRES.map((p, i) => (
                <path key={p} d={p} pathLength={1} data-draw="" style={d(1250 + i * 60)} />
              ))}
            </g>
            <g className={s.wireEnds}>
              {OUT_ENDS.map((y, i) => (
                <circle key={y} cx="1185" cy={y} r="3.4" data-reveal="fade" style={d(1700 + i * 80)} />
              ))}
            </g>
            {/* Travelling dots: once on entry, then a slow idle pulse while on screen. */}
            <g className={s.dots}>
              {IN_WIRES.map((p, i) => (
                <path key={p} className={s.dotIn} d={p} pathLength={1} style={d(450 + i * 90)} />
              ))}
              {OUT_WIRES.map((p, i) => (
                <path key={p} className={s.dotOut} d={p} pathLength={1} style={d(1400 + i * 80)} />
              ))}
              {IN_WIRES.map((p, i) => (
                <path key={`l${p}`} className={s.loopIn} d={p} pathLength={1} data-loop="" style={d(3200 + i * 140)} />
              ))}
              {OUT_WIRES.map((p, i) => (
                <path key={`l${p}`} className={s.loopOut} d={p} pathLength={1} data-loop="" style={d(3200 + i * 120)} />
              ))}
            </g>
          </svg>

          <span className={s.joint} aria-hidden="true">
            <span className={s.jointDot} data-loop="" />
          </span>

          {/* Superlinked SIE: reads and finds */}
          <div className={s.core}>
            <h3 className={`${s.tag} ${s.tagCore}`} data-reveal="fade" style={d(300)}>
              Superlinked SIE - reads and finds
            </h3>
            <div className={s.panel}>
              <span className={s.panelLine} aria-hidden="true" />
              <span className={s.panelPulse} aria-hidden="true" data-loop="" />
              <p className={s.pill}>
                <span className={s.pillBy}>Powered by</span>
                <SuperlinkedLogo className={s.pillLogo} />
              </p>
              <ul className={s.caps}>
                {CAPS.map((c, i) => (
                  <li key={i} className={s.cap} style={d(1100 + i * 110)}>
                    <span className={s.capGlyph} aria-hidden="true">
                      {c.icon}
                    </span>
                    <span className={s.capName}>{c.name}</span>
                    <span className={s.capModel}>{c.model}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className={s.robot} aria-hidden="true">
              <Art asset={ASSETS.workRobot} alt="" originX={ASSETS.workRobot.x} originY={ASSETS.workRobot.y} className={s.robotBase} />
              <Art
                asset={ASSETS.workRobotArm}
                alt=""
                originX={ASSETS.workRobot.x}
                originY={ASSETS.workRobot.y}
                className={`${s.robotLayer} ${s.robotArm}`}
                data-loop=""
              />
              <Art
                asset={ASSETS.workRobotEyes}
                alt=""
                originX={ASSETS.workRobot.x}
                originY={ASSETS.workRobot.y}
                className={`${s.robotLayer} ${s.robotEyes}`}
                data-loop=""
              />
            </div>
          </div>

          <span className={`${s.joint} ${s.jointOut}`} aria-hidden="true">
            <span className={s.jointDot} data-loop="" />
          </span>

          {/* tmrw: worked out in code */}
          <div className={s.outputs}>
            <h3 className={`${s.tag} ${s.tagOut}`} data-reveal="fade" style={d(1200)}>
              tmrw - worked out in code
            </h3>
            <ul className={s.outList}>
              {OUTPUTS.map((o, i) => (
                <li key={o.title} className={`${s.card} ${s.outCard} ${o.cls}`} data-reveal="right" style={d(1350 + i * 110)}>
                  <span className={`${s.tile} ${s.outTile} ${o.tile}`} aria-hidden="true">
                    {o.icon}
                  </span>
                  <div className={s.cardText}>
                    <h4 className={s.cardTitle}>{o.title}</h4>
                    <p className={s.cardBody}>{o.body}</p>
                  </div>
                  {o.check && (
                    <span className={s.check} aria-hidden="true">
                      <Check />
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className={s.watch} data-reveal="fade" style={d(1900)}>
              <Refresh className={s.watchIcon} />
              Checks every open promise again each day, and when a message or payment arrives.
            </p>
            <Label className={s.illus}>Illustration - sample shop, no live model calls</Label>
          </div>
        </div>

        <ul className={s.strip} data-reveal="up" style={d(200)}>
          {STRIP.map((it) => (
            <li key={it.a} className={s.stripItem}>
              <span className={`${s.stripTile} ${it.tile}`} aria-hidden="true">
                {it.icon}
              </span>
              <span className={s.stripText}>
                <span className={s.stripA}>{it.a}</span> <span className={s.stripB}>{it.b}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className={`${f.frame} ${s.storyFrame}`}>
        <FollowPromise />
      </div>
    </section>
  );
}
