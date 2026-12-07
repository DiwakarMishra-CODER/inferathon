import { Closing } from "./closing/Closing";
import { LandingFooter } from "./closing/Footer";
import { Features } from "./features/Features";
import { landingHand, landingSans } from "./fonts";
import { Hero } from "./hero/Hero";
import { Intelligence } from "./intelligence/Intelligence";
import { MotionRoot } from "./motion/MotionRoot";
import { LandingNav } from "./nav/LandingNav";
import { Outcomes } from "./outcomes/Outcomes";
import { Problem } from "./problem/Problem";
import { Trust } from "./trust/Trust";
import s from "./landing.module.css";

/**
 * The public landing page: one illustrated story in seven parts, built from the approved mockups (Mockups/1-7.png).
 *
 * 1 Hero (Mockup 1) - 2 Problem (2) - 3 Intelligence engine, with Superlinked (3) - 4 Features for Indian shops (4) -
 * 5 Trust and the Margin Guard (5) - 6 Outcomes, with measured accuracy instead of the mockup's invented percentages (6)
 * - 7 Closing call to action and footer (7).
 *
 * A server component: only the nav, the motion root and the few interactive illustrations ship JavaScript. Every
 * interaction is an illustration of the sample shop: nothing here reads or writes the database, calls SIE or Gemini,
 * or moves money.
 */
export function LandingPage() {
  return (
    <MotionRoot className={`${s.root} ${landingSans.variable} ${landingHand.variable}`}>
      <a className={s.skip} href="#main">
        Skip to content
      </a>
      <LandingNav />
      <main id="main">
        <Hero />
        <Problem />
        <Intelligence />
        <Features />
        <Trust />
        <Outcomes />
        <Closing />
      </main>
      <LandingFooter />
    </MotionRoot>
  );
}
