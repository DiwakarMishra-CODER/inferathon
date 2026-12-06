import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ActionProposal } from "@/types";
import { createExecutor } from "./executor";
import { ExecutionError } from "./flow";

/** The ASK_SUPPLIER executor against a fake database: a supplier message carries no customer order. */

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
    const result = await createExecutor(db)(askSupplier);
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
    expect(result.detail).toBe("Asked Ghee Shakkar Traders for more time (simulated). No payment date was changed.");
    expect(result.paymentIds).toEqual([]);
  });

  it("fails plainly when the supplier is no longer there", async () => {
    const { db, created } = fakeDb(null);
    await expect(createExecutor(db)(askSupplier)).rejects.toBeInstanceOf(ExecutionError);
    expect(created).toEqual([]);
  });
});
