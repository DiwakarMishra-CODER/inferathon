import type { Metadata } from "next";
import { Stage } from "@/components/tmrw/Stage";

export const metadata: Metadata = {
  title: { absolute: "tmrw" },
  description: "Know tomorrow before it arrives. A small Indian shop's money month, on one page, kept up to date by an agent.",
};

export default function TmrwPage() {
  return <Stage />;
}
