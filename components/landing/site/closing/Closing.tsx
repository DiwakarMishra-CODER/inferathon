import type { CSSProperties } from "react";
import { ASSETS, type Asset } from "../assets";
import { LINKS } from "../content";
import { Art } from "../shared/Art";
import { Ticks, TmrwLogo } from "../shared/Brand";
import { LandingButton } from "../shared/Button";
import { Underlined } from "../shared/Text";
import s from "../landing.module.css";
import c from "./closing.module.css";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/** A layer's pivot (canvas px, from the manifest) as a transform origin, so a bob or a blink turns where it should. */
const pivot = (a: Asset): CSSProperties =>
  a.pivot ? { transformOrigin: `${((a.pivot.x / a.w) * 100).toFixed(2)}% ${((a.pivot.y / a.h) * 100).toFixed(2)}%` } : {};

/**
 * 7. Closing (Mockup 7): the call to try the demo, on the dark green, between the proud shopkeeper at his shelf and
 * the robot giving a thumbs-up at its laptop, both on one light-wood counter. On entering view: the headline rises,
 * the shopkeeper slides in from the left, the robot from the right and gives two small thumbs-up bobs; both blink now
 * and then (data-loop, paused off screen, off with reduced motion).
 */
export function Closing() {
  return (
    <section id="start" className={c.section} aria-labelledby="start-title" data-observe="">
      <div className={`${s.frame} ${c.frame}`}>
        <div className={c.copy}>
          <span data-reveal="up" className={c.logoWrap}>
            <TmrwLogo accent="ticks" className={c.logo} />
          </span>
          <h2 id="start-title" className={c.title} data-reveal="up" style={d(100)}>
            A better tomorrow <br className={c.br} />
            starts{" "}
            <Underlined tone="orange" className={c.em} delay="650ms">
              today.
            </Underlined>
          </h2>
          <p className={c.text} data-reveal="up" style={d(220)}>
            Turn everyday business conversations into <br className={c.br} />
            clear actions, safer decisions and better outcomes.
          </p>
          <span className={c.ctaWrap} data-reveal="up" style={d(360)}>
            <LandingButton href={LINKS.demo} variant="cream" icon="arrow" className={c.cta}>
              Experience tmrw
            </LandingButton>
          </span>
        </div>

        <div className={c.scene}>
          <div className={c.shop} data-reveal="left" style={d(260)}>
            <Art asset={ASSETS.proudShop} alt="" originX={ASSETS.proudShop.x} originY={ASSETS.proudShop.y} className={c.layer} />
            <Art
              asset={ASSETS.proudShopEyes}
              alt=""
              originX={ASSETS.proudShop.x}
              originY={ASSETS.proudShop.y}
              className={`${c.layer} ${c.over} ${c.shopEyes}`}
              style={pivot(ASSETS.proudShopEyes)}
              data-loop=""
            />
            <Ticks className={c.shopTicks} draw="reveal" />
          </div>

          <div className={c.robot} data-reveal="right" style={d(380)}>
            <Art asset={ASSETS.thumbsRobot} alt="" originX={ASSETS.thumbsRobot.x} originY={ASSETS.thumbsRobot.y} className={c.layer} />
            <Art
              asset={ASSETS.thumbsRobotArm}
              alt=""
              originX={ASSETS.thumbsRobot.x}
              originY={ASSETS.thumbsRobot.y}
              className={`${c.layer} ${c.over} ${c.arm}`}
              style={pivot(ASSETS.thumbsRobotArm)}
            />
            <Art
              asset={ASSETS.thumbsRobotEyes}
              alt=""
              originX={ASSETS.thumbsRobot.x}
              originY={ASSETS.thumbsRobot.y}
              className={`${c.layer} ${c.over} ${c.robotEyes}`}
              style={pivot(ASSETS.thumbsRobotEyes)}
              data-loop=""
            />
            <Ticks className={c.robotTicks} draw="reveal" />
          </div>
          <span className={c.counter} aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
