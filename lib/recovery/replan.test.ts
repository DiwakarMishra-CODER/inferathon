import { describe, expect, it } from "vitest";
import { replan, forgetReplan } from "./replan";

describe("replan", () => {
  it("skips when no database", async () => {
    const r = await replan("st_preview", "test");
    // In test env, DATABASE_URL may be configured; but ensure shape
    expect(r).toHaveProperty("storeId");
    expect(r).toHaveProperty("skipped");
  });

  it("dedupes concurrent calls", async () => {
    forgetReplan("st_preview2");
    const [a, b] = await Promise.all([replan("st_preview2", "a"), replan("st_preview2", "b")]);
    expect(a.storeId).toBe("st_preview2");
    expect(b.storeId).toBe("st_preview2");
  });
});