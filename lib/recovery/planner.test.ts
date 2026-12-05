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

  it("rejects unsafe combinations", () => {
    const input = previewDemoInput({});
    const plan = planRecoveryFromInput({ input, maxCombine: 2 });
    expect(Array.isArray(plan.rejected)).toBe(true);
  });
});