import { describe, expect, it } from "vitest";
import { previewDemoForecast } from "@/lib/forecast";
import { buildLandingStory } from "./story";

describe("the landing page story", () => {
  const story = buildLandingStory();

  it("plays the real 30-day forecast, with Thu 10 Dec ₹7,000 short", () => {
    const base = previewDemoForecast();
    expect(story.days).toHaveLength(30);
    expect(story.days.map((d) => d.closingCents)).toEqual(base.days.map((d) => d.closingCents));
    const short = story.days[story.shortIndex!]!;
    expect(short.label).toBe("Thu 10 Dec");
    expect(short.closingCents).toBe(43_000_00);
    expect(short.narrator).toBe("Thu 10 Dec: the milk bill and rent land the same day. ₹43,000 left, ₹7,000 less than the shop needs.");
    expect(short.moves.filter((m) => m.kind === "out").map((m) => m.label).sort()).toEqual(["Doodhwala Dairy", "Shop rent"]);
  });

  it("writes every narrator line in the house voice", () => {
    for (const d of story.days) {
      expect(d.narrator).not.toContain("!");
      expect(d.narrator).not.toMatch(/₹\d[\d,]*\.\d/); // whole rupees in sentences
    }
    expect(story.days[0]!.narrator.startsWith("Today:")).toBe(true);
  });
});

describe("the landing page's fixes, recovery and receipts", () => {
  const story = buildLandingStory();

  it("explains the clash on Thu 10 Dec: ₹95,000 due, ₹88,000 free above the cushion, ₹7,000 short", () => {
    expect(story.clash).toMatchObject({ label: "Thu 10 Dec", dueCents: 95_000_00, freeCents: 88_000_00, shortByCents: 7_000_00 });
    expect(story.clash!.dues.map((d) => d.name).sort()).toEqual(["Doodhwala Dairy", "Shop rent"]);
  });

  it("offers the story's fixes, each from the real forecast, each needing the owner's OK", () => {
    const short = story.shortIndex!;
    const byLabel = Object.fromEntries(story.fixes.map((f) => [f.label, f]));
    expect(Object.keys(byLabel)).toEqual(["Remind Shubh Vivah Caterers", "Move Doodhwala Dairy to Sat 12 Dec", "Borrow ₹7,000"]);
    expect(byLabel["Remind Shubh Vivah Caterers"]!.states[short]).toBe("covered");
    expect(byLabel["Move Doodhwala Dairy to Sat 12 Dec"]!.states[short]).toBe("covered");
    expect(byLabel["Borrow ₹7,000"]!.states[short]).toBe("tight");
    for (const f of story.fixes) {
      expect(f.decision).toBe("ESCALATE");
      expect(f.ruleNumber).toBe(8);
      expect(f.states).not.toContain("short");
    }
  });

  it("counts the full ₹48,000 when Shubh Vivah Caterers pay by UPI (no fee), and it covers the day", () => {
    expect(story.recovery).toMatchObject({ customer: "Shubh Vivah Caterers", grossCents: 48_000_00, netCents: 48_000_00, feeCents: 0, dueOnLabel: "Tue 1 Dec", shortBeforeCents: 7_000_00, shortAfterCents: 0 });
    expect(story.recovery!.due).toMatchObject({ name: "Doodhwala Dairy", readyBeforeCents: 53_000_00, readyAfterCents: 60_000_00 });
  });

  it("prints three real Guard decisions: needs your OK, blocked for consent, blocked as already paid", () => {
    const decided = story.receipts.map(({ receipt }) => [receipt.decision.decision, receipt.decision.headlineRule]);
    expect(decided).toEqual([
      ["ESCALATE", "OWNER_APPROVAL"],
      ["BLOCK", "CONSENT"],
      ["BLOCK", "ALREADY_PAID"],
    ]);
    for (const { caption } of story.receipts) expect(caption).not.toContain("!");
    expect(story.receipts[2]!.receipt.decision.paymentIdsChecked).toEqual(["SIM-UPI-4F2A9C61B0", "612345678901"]);
  });
});
