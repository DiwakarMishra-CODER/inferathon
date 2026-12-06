import { describe, expect, it, vi } from "vitest";
import type { ActionProposal } from "@/types";
import { checkUpi, contextLoader } from "./context";
import { withPaymentLink } from "./executor";

describe("the UPI check behind rule 1", () => {
  it("needs no lookup for an order that never had a payment request", async () => {
    let called = false;
    expect(await checkUpi(null, async () => ((called = true), { status: "CREATED", utr: null }))).toEqual({ kind: "NO_UPI_REQUEST" });
    expect(called).toBe(false);
  });

  it("reports what the UPI records say, with the UTR once paid", async () => {
    expect(await checkUpi("SIM-UPI-A1", async () => ({ status: "PAID", utr: "612345678901" }))).toEqual({ kind: "CHECKED", upiRequestId: "SIM-UPI-A1", status: "PAID", utr: "612345678901" });
  });

  it("reports unknown instead of guessing, when the request isn't found or the records can't be read", async () => {
    expect(await checkUpi("SIM-UPI-A1", async () => null)).toEqual({ kind: "UNREACHABLE", upiRequestId: "SIM-UPI-A1" });
    expect(
      await checkUpi("SIM-UPI-A1", async () => {
        throw new Error("timeout");
      }),
    ).toEqual({ kind: "UNREACHABLE", upiRequestId: "SIM-UPI-A1" });
  });
});

describe("the supplier message count behind rule 3", () => {
  it("excludes the proposal being checked, so a second ask is not blocked by its own row at recheck", async () => {
    const proposal = {
      id: "prop_ask_2",
      storeId: "st_test",
      type: "ASK_SUPPLIER",
      target: { kind: "PAYEE", id: "payee_doodh", label: "Doodhwala Dairy" },
      amountCents: 60_000_00,
      proposedBy: { kind: "AGENT", agent: "RECOVERY" },
      idempotencyKey: "run_a:ASK_SUPPLIER:payee_doodh:2",
      sequence: 2,
      draftText: "Namaste Doodhwala Dairy, could we pay a few days later?",
      params: { payeeId: "payee_doodh", dueId: "due_1", message: "Namaste Doodhwala Dairy, could we pay a few days later?" },
      createdAt: "2026-12-03T10:00:00+05:30",
      demoDate: "2026-12-03",
    } as unknown as ActionProposal;
    let seenWhere: unknown = null;
    const db = {
      proposal: {
        count: vi.fn(async (args: { where: unknown }) => {
          seenWhere = args.where;
          return 1;
        }),
      },
    };
    const ctx = await contextLoader(db as never)(proposal);
    expect(ctx.supplierMessagesLast48h).toBe(1);
    expect(seenWhere).toMatchObject({ storeId: "st_test", id: { not: "prop_ask_2" }, targetId: "payee_doodh" });
  });
});

describe("the reminder's payment link", () => {
  it("is put in by code, where the draft asks for it, or at the end", () => {
    expect(withPaymentLink("You can pay by UPI here: {payment_link}. Thank you", "https://pay/1")).toBe("You can pay by UPI here: https://pay/1. Thank you");
    expect(withPaymentLink("Your order is waiting.", "https://pay/1")).toBe("Your order is waiting.\n\nhttps://pay/1");
  });
});
