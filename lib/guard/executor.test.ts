import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ActionProposal } from "@/types";
import type { SieApi } from "@/lib/sie";
import { createExecutor } from "./executor";
import { ExecutionError } from "./flow";

/** The ASK_SUPPLIER executor against a fake database: a supplier message carries no customer order. */

/** SIE's guard model answering one verdict, as Qwen3Guard does ("Unsafe", "Unethical Acts"). */
function guardSays(verdict: "Safe" | "Unsafe" | "Controversial", categories: string[] = []): SieApi {
  return { guard: async (model: string) => ({ verdict, categories, info: { model, ms: 900, credits: 3 } }) } as unknown as SieApi;
}

const askSupplier: ActionProposal = {
  id: "prop_test",
  storeId: "st_test",
  type: "ASK_SUPPLIER",
  target: { kind: "PAYEE", id: "payee_ghee", label: "Ghee Shakkar Traders" },
  amountCents: 42_000_00,
  proposedBy: { kind: "AGENT", agent: "RECOVERY" },
  idempotencyKey: "run_test:ASK_SUPPLIER:payee_ghee:1",
  sequence: 1,
  draftText: "Namaste Ghee Shakkar Traders, the approved text.",
  params: { payeeId: "payee_ghee", dueId: "due_ghee_2026-12-18", message: "Namaste Ghee Shakkar Traders, the approved text." },
  createdAt: "2026-12-03T10:00:00+05:30",
  demoDate: "2026-12-03",
};

function fakeDb(payee: { id: string; name: string } | null) {
  const created: Array<Record<string, unknown>> = [];
  const db = {
    payee: { findFirst: async () => payee },
    outboxMessage: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      },
    },
  } as unknown as PrismaClient;
  return { db, created };
}

describe("executor ASK_SUPPLIER", () => {
  it("puts the approved text in the simulated outbox with no order id", async () => {
    const { db, created } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const result = await createExecutor(db, { sie: guardSays("Safe") })(askSupplier);
    expect(created).toEqual([
      {
        storeId: "st_test",
        proposalId: "prop_test",
        orderId: null,
        to: "Ghee Shakkar Traders",
        subject: "Message to Ghee Shakkar Traders",
        body: "Namaste Ghee Shakkar Traders, the approved text.",
        checkoutUrl: "",
        upiRequestId: null,
        simulated: true,
      },
    ]);
    expect(result.detail).toBe("Asked Ghee Shakkar Traders for more time (simulated). No payment date was changed. Checked by Qwen3Guard-Gen-4B on SIE: safe.");
    expect(result.paymentIds).toEqual([]);
  });

  it("fails plainly when the supplier is no longer there", async () => {
    const { db, created } = fakeDb(null);
    await expect(createExecutor(db, { sie: null })(askSupplier)).rejects.toBeInstanceOf(ExecutionError);
    expect(created).toEqual([]);
  });

  it("sends nothing when the guard model flags the message, and says why", async () => {
    const { db, created } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const run = createExecutor(db, { sie: guardSays("Unsafe", ["Unethical Acts"]) })(askSupplier);
    await expect(run).rejects.toThrow("Message to Ghee Shakkar Traders: Qwen3Guard-Gen-4B on SIE flagged it as unsafe (Unethical Acts), so it wasn't sent.");
    expect(created).toEqual([]);
  });

  it("sends nothing when the guard model can't answer (fails closed)", async () => {
    const { db, created } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const down = { guard: async () => Promise.reject(new Error("gateway timeout")) } as unknown as SieApi;
    const quiet = { error: console.error };
    console.error = () => undefined;
    await expect(createExecutor(db, { sie: down })(askSupplier)).rejects.toBeInstanceOf(ExecutionError);
    console.error = quiet.error;
    expect(created).toEqual([]);
  });

  it("marks a message sent from a copy without SIE as not checked", async () => {
    const { db } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const result = await createExecutor(db, { sie: null })(askSupplier);
    expect(result.detail).toContain("Not checked by a guard model: SIE isn't set up on this copy.");
  });
});
