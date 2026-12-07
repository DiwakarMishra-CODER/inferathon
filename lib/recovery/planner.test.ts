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
    expect(plan.options.length).toBe(469);
    expect(plan.options.slice(0, 3).map((o) => `${o.id}:${o.score}`)).toEqual([
      "fix_gap_loan+ask_st_preview_due_gas_2026-12-12+ask_st_preview_due_staff_2026-12-07:151536",
      "ask_st_preview_due_gas_2026-12-12+ask_st_preview_due_staff_2026-12-07:145426",
      "ask_st_preview_due_electricity_2026-12-05+ask_st_preview_due_gas_2026-12-12+ask_st_preview_due_staff_2026-12-07:145421",
    ]);
  });

  it("rejects unsafe combinations", () => {
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input, maxCombine: 2 });
    expect(Array.isArray(plan.rejected)).toBe(true);
  });
});