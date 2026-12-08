import { describe, it, expect } from "vitest";
import type { ActionProposal } from "@/types";
import type { GuardContext } from "@/lib/guard";
import type { StoreRows } from "@/lib/forecast";
import { inputFromRows, deduplicatePromises, previewDemoForecast, runForecast } from "@/lib/forecast";
import { runRules } from "@/lib/guard";

const TODAY = "2026-12-03";

describe("Commitment lifecycle", () => {
  it("counts a revised promise once (same promiseId), keeping the revision even on an earlier day", () => {
    const promises = [
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-10", amountCents: 4800000 },
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-05", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(1);
    expect(result[0].amountCents).toBe(3000000);
    expect(result[0].date).toBe("2026-12-05");
  });

  it("counts two instalments for one order on their own days, never collapsing them", () => {
    const rows: StoreRows = {
      store: { id: "st_test", minimumBalanceCents: 5000000, tightMarginCents: 100000, openingBalanceCents: 10000000, openingBalanceOn: "2026-11-01" },
      ledger: [],
      payees: [],
      dues: [],
      setAsides: [],
      gapLoans: [],
      pendingOrders: [{
        id: "ord_1", number: 1090, totalCents: 4800000, netCents: 4800000, riskHold: false, cleared: true,
        failedAttempts: 0, placedOn: "2026-12-01", customerFirstSeenOn: "2026-11-01", customerPaidOrders: 4,
      }],
      typicalOrderCents: 4800000,
      promises: [
        { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-05", amountCents: 2000000 },
        { promiseId: "prm_2", orderId: "ord_1", date: "2026-12-10", amountCents: 2800000 },
      ],
    };
    const input = inputFromRows(rows, "st_test", TODAY);
    expect(input.promises).toEqual([
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-05", amountCents: 2000000 },
      { promiseId: "prm_2", orderId: "ord_1", date: "2026-12-10", amountCents: 2800000 },
    ]);
    const forecast = runForecast(input);
    expect(forecast.days.find((d) => d.date === "2026-12-05")!.expectedInCents).toBe(2000000);
    expect(forecast.days.find((d) => d.date === "2026-12-10")!.expectedInCents).toBe(2800000);
    // The pending remainder is suppressed: the instalments are the order's only counted cash-in.
    expect(input.extraIn.get(TODAY) ?? 0).toBe(0);
  });

  it("excludes a risk-held order's promise from forecast income (held, not counted, not promised)", () => {
    const rows: StoreRows = {
      store: { id: "st_test", minimumBalanceCents: 5000000, tightMarginCents: 100000, openingBalanceCents: 10000000, openingBalanceOn: "2026-11-01" },
      ledger: [],
      payees: [],
      dues: [],
      setAsides: [],
      gapLoans: [],
      pendingOrders: [{
        id: "ord_risky", number: 1200, totalCents: 4800000, netCents: 2300000, riskHold: true, cleared: false,
        failedAttempts: 2, placedOn: "2026-12-01", customerFirstSeenOn: "2026-12-01", customerPaidOrders: 0,
      }],
      typicalOrderCents: 4800000,
      promises: [{ promiseId: "prm_risky", orderId: "ord_risky", date: "2026-12-10", amountCents: 500000 }],
    };
    const input = inputFromRows(rows, "st_test", TODAY);
    expect(input.promises).toEqual([]);
    expect(input.extraIn.get(TODAY) ?? 0).toBe(0);
    expect(input.heldByDate.get(TODAY)).toBe(2300000);
  });

  it("a promise whose date has already passed is not counted (missed deadline preserved, not re-counted)", () => {
    const rows: StoreRows = {
      store: { id: "st_test", minimumBalanceCents: 5000000, tightMarginCents: 100000, openingBalanceCents: 10000000, openingBalanceOn: "2026-11-01" },
      ledger: [],
      payees: [],
      dues: [],
      setAsides: [],
      gapLoans: [],
      pendingOrders: [],
      typicalOrderCents: 0,
      promises: [{ orderId: "ord_late", date: "2026-12-01", amountCents: 4800000 }],
    };
    const input = inputFromRows(rows, "st_test", TODAY);
    expect(input.extraIn.has("2026-12-01")).toBe(false);
  });

  it("a future promise is counted on its day", () => {
    const rows: StoreRows = {
      store: { id: "st_test", minimumBalanceCents: 5000000, tightMarginCents: 100000, openingBalanceCents: 10000000, openingBalanceOn: "2026-11-01" },
      ledger: [],
      payees: [],
      dues: [],
      setAsides: [],
      gapLoans: [],
      pendingOrders: [],
      typicalOrderCents: 0,
      promises: [{ orderId: "ord_future", date: "2026-12-10", amountCents: 2500000 }],
    };
    const input = inputFromRows(rows, "st_test", TODAY);
    expect(input.promises).toEqual([{ orderId: "ord_future", date: "2026-12-10", amountCents: 2500000 }]);
  });

  it("a partially paid order with an eligible promise counts only the promise remaining, never the pending remainder today as well", () => {
    // Canonical contract: obligation ₹48,000, verified receipt ₹25,000 allocated, latest promise
    // commitment ₹30,000, so ₹5,000 remains under the promise. The ₹23,000 pending remainder must not
    // arrive today on top of the ₹5,000 on the promised day, and the unpromised ₹18,000 is not cash.
    const base: StoreRows = {
      store: { id: "st_test", minimumBalanceCents: 5000000, tightMarginCents: 100000, openingBalanceCents: 10000000, openingBalanceOn: "2026-11-01" },
      ledger: [],
      payees: [],
      dues: [],
      setAsides: [],
      gapLoans: [],
      pendingOrders: [{
        id: "ord_1", number: 1090, totalCents: 4800000, netCents: 2300000, riskHold: false, cleared: true,
        failedAttempts: 0, placedOn: "2026-12-01", customerFirstSeenOn: "2026-11-01", customerPaidOrders: 4,
      }],
      typicalOrderCents: 4800000,
    };
    const withoutPromise = inputFromRows(base, "st_test", TODAY);
    expect(withoutPromise.extraIn.get(TODAY)).toBe(2300000);

    const input = inputFromRows({ ...base, promises: [{ orderId: "ord_1", date: "2026-12-10", amountCents: 500000 }] }, "st_test", TODAY);
    expect(input.extraIn.get(TODAY) ?? 0).toBe(0);
    expect(input.promises).toEqual([{ orderId: "ord_1", date: "2026-12-10", amountCents: 500000 }]);
  });

  it("reserve violation (action makes a day worse) is BLOCK, while an already-short day that the action doesn't worsen is allowed", () => {
    const recovered = previewDemoForecast({ recovered: true });
    const short = previewDemoForecast();
    const proposal: ActionProposal = {
      id: "prop_loan",
      storeId: "st_test",
      type: "GAP_LOAN",
      target: { kind: "STORE", id: "st_test", label: "Gap loan" },
      amountCents: 700000,
      proposedBy: { kind: "OWNER" },
      sequence: 1,
      draftText: null,
      createdAt: "2026-12-03T10:00:00+05:30",
      demoDate: TODAY,
      idempotencyKey: "run_a:GAP_LOAN:st_test:1",
      params: { amountCents: 700000, feeCents: 14000, repayOn: "2026-12-12" },
    } as ActionProposal;

    const ctxFunding: GuardContext = {
      order: { id: "ord_1090", number: 1090, status: "ABANDONED", riskHold: false, totalCents: 4800000, upiRequestId: null, customerName: "Shubh Vivah Caterers", contactConsent: true },
      orderMissing: false,
      upi: { kind: "NO_UPI_REQUEST" },
      remindersLast48h: 0,
      duplicate: false,
      forecast: { kind: "READY", before: short, after: short },
      spentLast7DaysCents: 0,
    };
    const ctxReserve: GuardContext = {
      ...ctxFunding,
      forecast: { kind: "READY", before: recovered, after: short },
    };

    const fundingRule = runRules(proposal, ctxFunding).find((r) => r.id === "MINIMUM_BALANCE")!;
    const reserveRule = runRules(proposal, ctxReserve).find((r) => r.id === "MINIMUM_BALANCE")!;

    expect(fundingRule.outcome).toBe("PASS");
    expect(fundingRule.reason).toContain("already short");
    expect(reserveRule.outcome).toBe("FAIL");
    expect(reserveRule.onFail).toBe("BLOCK");
  });
});
