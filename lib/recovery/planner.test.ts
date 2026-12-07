import { describe, expect, it } from "vitest";
import { previewDemoInput } from "@/lib/forecast";
import { planRecoveryFromInput } from "./planner";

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
    // scores must be exactly what recomputing it per subset used to produce.
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input });
    expect(plan.options.length).toBe(81);
    expect(plan.options.slice(0, 3).map((o) => `${o.id}:${o.score}`)).toEqual([
      "fix_move_st_preview_payee_milk_due_2026-12-10+ask_st_preview_due_gas_2026-12-05:142821",
      "fix_move_st_preview_payee_milk_due_2026-12-10+ask_st_preview_due_gas_2026-12-05+ask_st_preview_payee_milk_due_2026-12-20:142816",
      "fix_move_st_preview_payee_milk_due_2026-12-10+ask_st_preview_due_gas_2026-12-05+ask_st_preview_payee_milk_due_2026-12-30:142816",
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
});
