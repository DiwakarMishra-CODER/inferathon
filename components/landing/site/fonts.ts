import { Google_Sans, Kalam } from "next/font/google";

/**
 * The landing page's two faces, matched to the approved mockups (Mockups/1-7.png):
 * Google Sans for every heading and line of copy (bold italic for the green and orange emphasis words), and Kalam,
 * a marker hand, for the things the shopkeeper writes: bills, sticky notes, the WhatsApp lines in the problem scene.
 * Scoped to the landing root through CSS variables, so no other screen changes.
 */
export const landingSans = Google_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  style: ["normal", "italic"],
  variable: "--lp-font-sans",
  display: "swap",
});

export const landingHand = Kalam({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--lp-font-hand",
  display: "swap",
  preload: false,
});
