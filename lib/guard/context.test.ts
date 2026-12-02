import { describe, expect, it } from "vitest";
import { checkUpi } from "./context";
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

describe("the reminder's payment link", () => {
  it("is put in by code, where the draft asks for it, or at the end", () => {
    expect(withPaymentLink("You can pay by UPI here: {payment_link}. Thank you", "https://pay/1")).toBe("You can pay by UPI here: https://pay/1. Thank you");
    expect(withPaymentLink("Your order is waiting.", "https://pay/1")).toBe("Your order is waiting.\n\nhttps://pay/1");
  });
});
