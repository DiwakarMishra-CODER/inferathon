/**
 * The landing illustration layers, cut from the approved mockups (Mockups/<mockup>.png, 1672 x 941) with transparent
 * backgrounds. Each layer's canvas is a rectangle of its mockup: x, y, w, h in mockup pixels, so placing it at (x, y)
 * reproduces the mockup. Layers of one character (base, arm, eyes) share the base's rectangle and stack exactly.
 * `pivot` is a transform origin in canvas pixels (an arm's shoulder, a head's neck), for animation.
 * Owner: Agent B keeps these values in sync with public/landing/manifest.json.
 */
export interface Asset {
  src: string;
  mockup: number;
  x: number;
  y: number;
  w: number;
  h: number;
  pivot?: { x: number; y: number };
}

const a = (src: string, mockup: number, x: number, y: number, w: number, h: number, pivot?: { x: number; y: number }): Asset => ({
  src,
  mockup,
  x,
  y,
  w,
  h,
  pivot,
});

export const ASSETS = {
  // Mockup 1, hero: the shop (awning, sign, display case, shopkeeper at the laptop, counter, tin, plant).
  heroScene: a("/landing/illustrations/hero-scene.webp", 1, 640, 60, 1032, 881),
  // Mockup 1, hero robot, waving. Base has the waving arm and the eyes removed; arm and eyes stack on top.
  heroRobot: a("/landing/characters/robot-hero.webp", 1, 740, 540, 250, 230),
  heroRobotArm: a("/landing/characters/robot-hero-arm.webp", 1, 740, 540, 250, 230, { x: 168, y: 150 }),
  heroRobotEyes: a("/landing/characters/robot-hero-eyes.webp", 1, 740, 540, 250, 230, { x: 118, y: 70 }),

  // Mockup 2, problem: the worried shopkeeper at the desk (chair, laptop, tin, desk).
  worried: a("/landing/characters/shopkeeper-worried.webp", 2, 630, 350, 880, 455),
  worriedEyes: a("/landing/characters/shopkeeper-worried-eyes.webp", 2, 630, 350, 880, 455, { x: 439, y: 110 }),
  thought: a("/landing/illustrations/thought-scribble.webp", 2, 1062, 270, 128, 130),
  leafRight: a("/landing/illustrations/leaves-right.webp", 2, 1515, 660, 157, 281),

  // Mockup 3, intelligence: shopkeeper with phone at the shop's edge (left); robot pointing, at its laptop (centre).
  phoneShop: a("/landing/characters/shopkeeper-phone.webp", 3, 0, 185, 335, 575),
  workRobot: a("/landing/characters/robot-work.webp", 3, 595, 480, 535, 262),
  workRobotArm: a("/landing/characters/robot-work-arm.webp", 3, 595, 480, 535, 262, { x: 253, y: 138 }),
  workRobotEyes: a("/landing/characters/robot-work-eyes.webp", 3, 595, 480, 535, 262, { x: 213, y: 71 }),
  leafTopLeft: a("/landing/illustrations/leaves-top-left.webp", 3, 0, 0, 175, 195),

  // Mockup 4, features: the shop counter with the shopkeeper on his phone.
  counter: a("/landing/illustrations/shop-counter.webp", 4, 548, 282, 562, 512),
  leafLeft: a("/landing/illustrations/leaves-left.webp", 4, 0, 730, 135, 211),

  // Mockup 7, closing (on the dark green): shopkeeper with arms crossed at the shelf; robot thumbs-up at its laptop.
  proudShop: a("/landing/characters/shopkeeper-proud.webp", 7, 0, 150, 450, 598),
  proudShopEyes: a("/landing/characters/shopkeeper-proud-eyes.webp", 7, 0, 150, 450, 598, { x: 287, y: 329 }),
  thumbsRobot: a("/landing/characters/robot-thumbs.webp", 7, 1205, 450, 400, 301),
  thumbsRobotArm: a("/landing/characters/robot-thumbs-arm.webp", 7, 1205, 450, 400, 301, { x: 203, y: 196 }),
  thumbsRobotEyes: a("/landing/characters/robot-thumbs-eyes.webp", 7, 1205, 450, 400, 301, { x: 250, y: 97 }),
} as const satisfies Record<string, Asset>;
