import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/site/LandingPage";

export const metadata: Metadata = {
  title: { absolute: "tmrw - the business promise agent for Indian shops" },
  description:
    "tmrw reads a shop's WhatsApp messages, voice notes and bills, remembers every promise to pay, sees the short day coming and suggests the next move. Every money action waits for the owner's OK.",
};

/**
 * The landing page (components/landing/site). Static: no database, no AI calls.
 */
export default function Page() {
  return <LandingPage />;
}
