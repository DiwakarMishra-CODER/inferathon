import { describe, expect, it } from "vitest";
import { demoInboxContext } from "./context";
import { decideLink, describeOrder, scoreWords } from "./link";

/** Shubh Vivah's two unpaid orders in the demo shop: the wedding mithai and the engagement gift boxes. */
const ctx = demoInboxContext();
const [wedding, giftBoxes] = ctx.openOrders.filter((o) => o.customerName === "Shubh Vivah Caterers");

describe("linking a message to one of a customer's orders", () => {
  it("describes each order from its items, with the words customers use", () => {
    expect(describeOrder(wedding!)).toBe(`Order #${wedding!.number}: 40 × Wedding mithai, per kg (shaadi ki mithai, shaadi wali mithai); ₹48,000 still owed, due Tue 1 Dec.`);
    expect(describeOrder(giftBoxes!)).toContain("10 × Festive gift box, 1 kg");
    expect(describeOrder(giftBoxes!)).toContain("₹12,000 still owed, due Mon 14 Dec.");
  });

  it("links only a clear winner", () => {
    const linked = decideLink([wedding!, giftBoxes!], [{ id: wedding!.id, score: 0.93 }, { id: giftBoxes!.id, score: 0.08 }]);
    expect(linked).toMatchObject({ kind: "linked", order: { id: wedding!.id }, score: 0.93, runnerUp: 0.08 });
    expect(scoreWords([wedding!, giftBoxes!], [{ id: giftBoxes!.id, score: 0.08 }, { id: wedding!.id, score: 0.93 }])).toBe(`#${wedding!.number} 0.93, #${giftBoxes!.number} 0.08`);
  });

  it("asks when two orders are close, when even the best is weak, or when there are no scores", () => {
    const question = `Which order is this about: #${wedding!.number} (40 × Wedding mithai, per kg, ₹48,000) or #${giftBoxes!.number} (10 × Festive gift box, 1 kg, ₹12,000)?`;
    expect(decideLink([wedding!, giftBoxes!], [{ id: wedding!.id, score: 0.62 }, { id: giftBoxes!.id, score: 0.55 }])).toEqual({ kind: "ask", question, best: 0.62 });
    expect(decideLink([wedding!, giftBoxes!], [{ id: wedding!.id, score: 0.3 }, { id: giftBoxes!.id, score: 0.01 }]).kind).toBe("ask");
    expect(decideLink([wedding!, giftBoxes!], []).kind).toBe("ask");
  });
});
