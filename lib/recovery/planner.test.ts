import { describe, expect, it } from "vitest";
import { previewDemoInput } from "@/lib/forecast";
import type { RecoveryPlanOption } from "@/types";
import { planRecoveryFromInput, visiblePlanOptions, visiblePlanRejections } from "./planner";

describe("recovery planner", () => {
  it("produces ranked options for the demo shortfall", () => {
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input });
    expect(plan.baseFirstShortfall).not.toBeNull();
    expect(plan.options.length).toBeGreaterThan(0);
    expect(plan.options[0]!.rank).toBe(1);
    expect(plan.options.map((o) => o.rank)).toEqual(plan.options.map((_, i) => i + 1));
  });

  it("handles a recovered scenario", () => {
    const input = previewDemoInput({ recovered: true });
    const plan = planRecoveryFromInput({ input });
    expect(plan.options).toBeDefined();
  });

  it("keeps the same ranked options for the demo fixture", () => {
    // The base forecast is memoised and threaded through the planner; the options, their order and their
    // scores must be exactly what recomputing it per subset used to produce. The count is 97 since the option
    // signature started distinguishing ASK_SUPPLIER from MOVE_PAYMENT on the same adjustment (previously those
    // pairs deduped to one option); the ranking of the survivors is unchanged.
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input });
    expect(plan.options.length).toBe(97);
    // The ask variants of the old MOVE combinations tie on score and win the id tie-break; scores unchanged.
    expect(plan.options.slice(0, 3).map((o) => `${o.id}:${o.score}`)).toEqual([
      "ask_st_preview_due_gas_2026-12-05+ask_st_preview_payee_milk_due_2026-12-10:142821",
      "fix_move_st_preview_payee_milk_due_2026-12-10+ask_st_preview_due_gas_2026-12-05:142821",
      "ask_st_preview_due_ghee_2026-12-18+ask_st_preview_due_gas_2026-12-05+ask_st_preview_payee_milk_due_2026-12-10:142816",
    ]);
  });

  it("rejects unsafe combinations", () => {
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input, maxCombine: 2 });
    expect(Array.isArray(plan.rejected)).toBe(true);
  });

  it("writes amounts in rupees and days as days, never raw paise or ISO dates", () => {
    const plan = planRecoveryFromInput({ input: previewDemoInput({}) });
    const text = [...plan.options.flatMap((o) => [o.title, o.detail, ...o.reasons]), ...plan.rejected.flatMap((r) => [r.title, r.reason])].join("\n");
    expect(text).not.toMatch(/\bpaise\b/);
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/(?<![₹\d,.])\d{6,}/);
    expect(text).toMatch(/₹\d/);
  });

  it("asks only suppliers for more days: never staff pay, rent or an auto-debit", () => {
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input });
    const kindOf = new Map(input.outs.map((d) => [d.id, d]));
    const asks = plan.options.flatMap((o) => o.actions).filter((a) => a.kind === "ASK_SUPPLIER");
    expect(asks.length).toBeGreaterThan(0);
    for (const a of asks) {
      const due = kindOf.get(a.dueId ?? "");
      expect(due?.kind).toBe("SUPPLIER");
      expect(due?.autoDebit ?? false).toBe(false);
    }
    expect(plan.options.some((o) => /Staff pay/.test(o.title))).toBe(false);
    for (const o of plan.options) {
      const payees = o.actions.filter((a) => a.kind === "ASK_SUPPLIER").map((a) => a.payeeId);
      expect(new Set(payees).size).toBe(payees.length);
    }
  });

  it("keeps a loan as the last resort: a safe plan without one ranks first", () => {
    const plan = planRecoveryFromInput({ input: previewDemoInput({}) });
    const top = plan.options[0]!;
    expect(top.safe).toBe(true);
    expect(top.actions.some((a) => a.kind === "GAP_LOAN")).toBe(false);
  });

  it.each([
    ["REFUSED", /refused/],
    ["EXPIRED", /expired/],
    ["WAITING", /waiting for their reply/],
  ] as const)("never re-asks a supplier whose ask is %s: it becomes a rejected entry, not an option", (status, reasonPattern) => {
    const input = previewDemoInput({});
    const due = input.outs.find((d) => d.status !== "PAID" && d.kind === "SUPPLIER" && !d.autoDebit)!;
    const plan = planRecoveryFromInput({ input, excludedAsks: [{ payeeId: due.payeeId, dueId: due.id, status }] });
    expect(plan.options.some((o) => o.actions.some((a) => a.kind === "ASK_SUPPLIER" && a.dueId === due.id))).toBe(false);
    const rejected = plan.rejected.find((r) => r.id === `ask_${due.id}`);
    expect(rejected).toBeDefined();
    expect(rejected!.reason).toMatch(reasonPattern);
  });

  it("only excludes the named bill: the same supplier's other bills can still be asked about", () => {
    const input = previewDemoInput({});
    const supplierDues = input.outs.filter((d) => d.status !== "PAID" && d.kind === "SUPPLIER" && !d.autoDebit);
    const [first, second] = supplierDues;
    if (!first || !second || second.payeeId !== first.payeeId) return; // fixture shape guard; demo milk repeats monthly
    const plan = planRecoveryFromInput({ input, excludedAsks: [{ payeeId: first.payeeId, dueId: first.id, status: "REFUSED" }] });
    expect(plan.options.some((o) => o.actions.some((a) => a.kind === "ASK_SUPPLIER" && a.dueId === second.id))).toBe(true);
  });

  it("distinguishes ASK_SUPPLIER from MOVE_PAYMENT carrying the same MOVE_DUE adjustment", () => {
    // The signature includes action kinds and targets, so asking the supplier and moving the payment by the
    // owner's own tap are two options even when both move the same bill to the same day.
    const plan = planRecoveryFromInput({ input: previewDemoInput({}) });
    const milk10 = "st_preview_payee_milk_due_2026-12-10";
    const singletonKinds = new Set(
      plan.options.filter((o) => o.actions.length === 1 && o.actions[0]!.dueId === milk10).map((o) => o.actions[0]!.kind),
    );
    expect(singletonKinds.has("MOVE_PAYMENT")).toBe(true);
    expect(singletonKinds.has("ASK_SUPPLIER")).toBe(true);
  });

  it("pins the best singleton supplier ask into the visible slice, deduped by option id", () => {
    const option = (id: string, rank: number, kind: RecoveryPlanOption["actions"][number]["kind"]): RecoveryPlanOption => ({
      id,
      rank,
      title: id,
      detail: id,
      actions: [{ kind, label: id, amountCents: 100_00, targetId: "t", payeeId: kind === "ASK_SUPPLIER" ? "p" : null, orderId: null, dueId: kind === "ASK_SUPPLIER" ? "d" : null, simulated: false }],
      shortDaysBefore: 1,
      shortDaysAfter: 0,
      minimumClosingBeforeCents: 0,
      minimumClosingAfterCents: 0,
      firstShortfallBefore: null,
      firstShortfallAfter: null,
      totalCostCents: 0,
      simulated: false,
      score: 0,
      reasons: [],
      safe: true,
    });
    const ranked = Array.from({ length: 20 }, (_, i) => option(`opt_${i + 1}`, i + 1, i === 17 ? "ASK_SUPPLIER" : "SET_ASIDE"));
    const visible = visiblePlanOptions(ranked);
    expect(visible).toHaveLength(16);
    expect(visible[15]!.id).toBe("opt_18");
    // Already inside the slice: no duplicate pin.
    const askEarly = Array.from({ length: 20 }, (_, i) => option(`opt_${i + 1}`, i + 1, i === 2 ? "ASK_SUPPLIER" : "SET_ASIDE"));
    const visibleEarly = visiblePlanOptions(askEarly);
    expect(visibleEarly).toHaveLength(15);
    expect(new Set(visibleEarly.map((o) => o.id)).size).toBe(15);
    // No singleton ask anywhere: plain top slice.
    expect(visiblePlanOptions(Array.from({ length: 20 }, (_, i) => option(`opt_${i + 1}`, i + 1, "SET_ASIDE")))).toHaveLength(15);
  });

  it("keeps supplier-ask rejections visible ahead of other rejected entries", () => {
    const visible = visiblePlanRejections(
      [
        { id: "fix_x", title: "Fix", reason: "no" },
        { id: "ask_due_1", title: "Ask", reason: "refused" },
        { id: "remind_o1", title: "Remind", reason: "no consent" },
      ],
      20,
    );
    expect(visible.map((r) => r.id)).toEqual(["ask_due_1", "fix_x", "remind_o1"]);
  });
});
