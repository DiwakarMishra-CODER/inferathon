import { beforeEach, describe, expect, it, vi } from "vitest";

const order = vi.hoisted(() => ({
  current: { id: "ord_1650", number: 1650, customerId: "cust_1", totalCents: 48_000_00, netCents: null as number | null, customer: { name: "Shubh Vivah Caterers" }, store: { name: "Chashni Sweets" }, items: [{ product: { name: "Wedding mithai, per kg" } }] },
}));
vi.mock("@/lib/shared/db", () => ({ getDb: () => ({ order: { findFirst: async () => order.current } }), isDatabaseConfigured: () => true }));
vi.mock("@/lib/shared/keys", () => ({ nextProposalKey: async () => ({ idempotencyKey: "run:SEND_REMINDER:ord_1650:2", sequence: 2 }) }));
vi.mock("@/lib/ai", () => ({
  draftReminder: async () => ({ body: "Namaste, a gentle reminder about order #1650.", source: "template" }),
  draftSupplierExtension: vi.fn(),
  supplierMessageProblem: vi.fn(),
}));
vi.mock("@/lib/shared/clock", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/shared/clock")>()), today: async () => "2026-12-03" }));

import { proposeReminder } from "./index";

describe("proposeReminder", () => {
  beforeEach(() => {
    order.current.netCents = null;
  });

  it("asks for what is still unpaid", async () => {
    order.current.netCents = 25_000_00;
    expect((await proposeReminder("st_1", "ord_1650")).amountCents).toBe(23_000_00);
  });

  it("still proposes a reminder for a fully paid order, so the Margin Guard blocks it with a receipt (rule 1)", async () => {
    order.current.netCents = 48_000_00;
    const p = await proposeReminder("st_1", "ord_1650");
    expect(p).toMatchObject({ type: "SEND_REMINDER", amountCents: 48_000_00, sequence: 2, target: { id: "ord_1650" } });
  });
});
