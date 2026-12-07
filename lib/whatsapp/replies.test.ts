import { describe, expect, it } from "vitest";
import type { InboxResult } from "@/types";
import { impactLine, replyFor } from "./replies";

const INBOX = "https://tmrw.example/inbox";
const result = (r: Record<string, unknown>) => ({ questions: [], proposal: null, impact: null, changeId: null, ...r }) as unknown as InboxResult;

describe("replyFor", () => {
  it("says what it read, what it does to the day, and that nothing changes until the owner keeps it", () => {
    const r = result({
      status: "CHECKS_PASSED",
      changeId: "c1",
      proposal: { title: "Doodhwala Dairy: ₹62,000 on Thu 10 Dec" },
      impact: { date: "2026-12-10", beforeState: "short", beforeShortCents: 700_000, afterState: "short", afterShortCents: 900_000 },
    });
    // No names or amounts: the guard model holds those back as personal or financial data. The Inbox has them.
    expect(replyFor(r, INBOX)).toBe(`Chashni Sweets demo: read. It changes Thu 10 Dec. Review it on the demo's Inbox page: ${INBOX}`);
    expect(replyFor(r, INBOX)).not.toMatch(/₹|Doodhwala/);
  });

  it("asks the agent's question when it needs an answer", () => {
    const r = result({ status: "QUESTION", questions: ["Is ₹62,000 the new bill, or ₹62 more", "Which day?"] });
    expect(replyFor(r, INBOX)).toBe(`Chashni Sweets demo: read, with one question for you first. Answer it on the demo's Inbox page: ${INBOX}`);
  });

  it("says when nothing changes, or when it's already on the month", () => {
    expect(replyFor(result({ status: "NO_ACTION" }), INBOX)).toBe("Chashni Sweets demo: read. Nothing in the month changes.");
    expect(replyFor(result({ status: "MATCHES_EXISTING", proposal: { title: "Rent: ₹35,000 on Thu 10 Dec" } }), INBOX)).toBe(
      "Chashni Sweets demo: read. It's already on the month, nothing to change.",
    );
  });

  it("follows the voice rules: no exclamation marks, no emoji", () => {
    const r = result({ status: "CHECKS_PASSED", changeId: "c1", proposal: { title: "Doodhwala Dairy: ₹62,000 on Thu 10 Dec" } });
    expect(replyFor(r, INBOX)).not.toMatch(/[!\u{1F300}-\u{1FAFF}]/u);
  });
});

describe("impactLine", () => {
  it("names the day's state before and after, with amounts only when short", () => {
    expect(impactLine({ date: "2026-12-10", beforeState: "short", beforeShortCents: 700_000, afterState: "covered", afterShortCents: 0 } as never)).toBe(
      "Thu 10 Dec: ₹7,000 short now, covered with this.",
    );
  });
});
