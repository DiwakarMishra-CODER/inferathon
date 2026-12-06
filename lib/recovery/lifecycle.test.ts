import { describe, expect, it } from "vitest";
import { ensureStore } from "@/lib/demo";
import { createRecoveryAction, listRecoveryActions, setRecoveryActionStatus, canRetryAction } from "./lifecycle";

describe("recovery lifecycle", () => {
  it("retry logic", () => {
    expect(canRetryAction(0, 3)).toBe(true);
    expect(canRetryAction(3, 3)).toBe(false);
  });

  it("creates and lists (db optional)", async () => {
    // With a database (CI), the store must exist first: a recovery action belongs to a store. Without one, this is a no-op.
    await ensureStore("st_preview");
    const id = await createRecoveryAction("st_preview", { kind: "ASK_SUPPLIER", payeeId: "p1", amountCents: 100 });
    if (id) {
      await setRecoveryActionStatus("st_preview", id, "WAITING");
      const rows = await listRecoveryActions("st_preview");
      expect(Array.isArray(rows)).toBe(true);
    }
  });
});