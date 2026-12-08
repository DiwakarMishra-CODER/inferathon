import { cache } from "react";
import type { Cents, IsoDate, StoreId } from "@/types";
import { buildDemoSeed, ensureStore, type DemoSeed } from "@/lib/demo";
import { addDays } from "@/lib/shared/dates";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { isRisky, scoreOrder, typicalOrderCents } from "@/lib/shared/risk";
import { deduplicatePromises, forecastFrom, inputFromRows, type PendingOrder, type StoreRows } from "./engine";
import { getForecastEligiblePromises } from "@/lib/promises";

/**
 * Reads one store's rows for the forecast. Seven small queries in parallel, memoised for the length of one
 * server request (React `cache`), so a page that asks for the forecast, the dues and the payees reads once.
 * With no database configured, the demo seed is used in memory (read-only), so the screens still show real maths.
 */
export async function readStoreRows(storeId: StoreId, today: IsoDate, retried = false): Promise<StoreRows> {
  if (!isDatabaseConfigured()) return rowsFromSeed(buildDemoSeed(storeId, today, "run_preview"));
  const db = getDb();
  const [store, ledger, payees, dues, setAsides, gapLoans, pending, paid, cleared] = await Promise.all([
    db.store.findUnique({
      where: { id: storeId },
      select: { id: true, minimumBalanceCents: true, tightMarginCents: true, openingBalanceCents: true, openingBalanceOn: true },
    }),
    db.ledgerEntry.findMany({
      where: { storeId },
      select: { id: true, occurredOn: true, direction: true, amountCents: true, category: true, description: true, payeeId: true },
    }),
    db.payee.findMany({ where: { storeId } }),
    db.due.findMany({ where: { storeId } }),
    db.setAside.findMany({ where: { storeId, active: true } }),
    db.gapLoan.findMany({ where: { storeId } }),
    db.order.findMany({
      where: { storeId, status: { in: ["PENDING", "PARTIALLY_PAID"] } },
      select: {
        id: true,
        number: true,
        totalCents: true,
        netCents: true,
        riskHold: true,
        failedAttempts: true,
        placedOn: true,
        customer: { select: { firstSeenOn: true, _count: { select: { orders: { where: { status: "PAID" } } } } } },
      },
    }),
    db.order.findMany({ where: { storeId, status: "PAID" }, select: { totalCents: true } }),
    db.proposal.findMany({ where: { storeId, type: "HOLD_ORDER", status: "OWNER_REJECTED" }, select: { targetId: true } }),
  ]);
  if (!store) {
    // A new visitor's first page renders alongside the layout that creates their copy, so it may not exist yet.
    // Create it here too (creating is safe to race) and read again, once.
    if (retried) throw new Error(`Store ${storeId} has no data.`);
    await ensureStore(storeId);
    return readStoreRows(storeId, today, true);
  }
  const clearedIds = new Set(cleared.map((c) => c.targetId));
  const typicalCents = typicalOrderCents(paid.map((o) => o.totalCents));
  const pendingMapped = pending.map((o) =>
    pendingOrder(o, { cleared: clearedIds.has(o.id), customerFirstSeenOn: o.customer.firstSeenOn, customerPaidOrders: o.customer._count.orders }),
  );
  // Authoritative Promise records (lib/promises): only OPEN/PARTIALLY_FULFILLED commitments dated today or later,
  // each already reduced to its remaining amount (promised minus verified allocated) by getForecastEligiblePromises.
  // Oldest first so deduplicatePromises keeps the newest row per promise id (a revision), while distinct
  // promise ids for one order (instalments) all count.
  const eligible = (await getForecastEligiblePromises(storeId, today)).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  // A promise counts only while its order is still unpaid: once the money arrives, the ledger has it.
  const orderObligationIds = eligible
    .filter((p) => p.obligationType === "ORDER" && p.obligationId)
    .map((p) => p.obligationId as string);
  const unpaidOrders = orderObligationIds.length
    ? await db.order.findMany({ where: { storeId, id: { in: orderObligationIds }, status: { in: ["ABANDONED", "FAILED", "PENDING", "PARTIALLY_PAID"] } }, select: { id: true, totalCents: true, netCents: true, riskHold: true } })
    : [];
  const unpaid = new Set(unpaidOrders.map((o) => o.id));
  // Risk hold wins over a kept promise: a promise for a risk-held order is not counted (its money
  // stays uncounted until the hold is released). Judged with the same inputs as the pending path:
  // the hold flag on any unpaid order, plus the risk score for pending orders the owner hasn't cleared.
  const riskyOrderIds = new Set<string>([
    ...unpaidOrders.filter((o) => o.riskHold).map((o) => o.id),
    ...pendingMapped.filter((o) => o.riskHold || (!o.cleared && isRisky(scoreOrder(o, typicalCents)))).map((o) => o.id),
  ]);
  // Per-obligation cap for ORDER promises: still owed = total minus what already arrived (Order.netCents).
  // DUE promises have no order total to cap by, so they stay uncapped (and are never collapsed either).
  const outstandingByOrder = new Map(unpaidOrders.filter((o) => !riskyOrderIds.has(o.id)).map((o) => [o.id, Math.max(0, o.totalCents - (o.netCents ?? 0))]));
  const promiseRows = eligible.flatMap((p) => {
    if (p.obligationType === "ORDER" && p.obligationId && (!unpaid.has(p.obligationId) || riskyOrderIds.has(p.obligationId))) return [];
    const orderId = p.obligationId ?? p.id;
    return [{ promiseId: p.id, orderId, date: p.promisedDate, amountCents: p.promisedAmountCents }];
  });
  const promises = deduplicatePromises(promiseRows, outstandingByOrder);
  // Single source of truth for an order's remaining cash-in: when an eligible promise exists for an
  // order, its remaining amount (already net of allocations) is counted on the promised day, so that
  // order's pending remainder (e.g. ₹23,000 of a ₹48,000 order with ₹25,000 received, where the promise
  // still has ₹5,000 to come) must not also be counted as arriving today. Orders without an eligible
  // promise keep counting their remainder today. Risk-held orders are not in this suppression set
  // (their promises were excluded above), so a pending risk-held order stays in pendingOrders and the
  // engine holds its money instead of counting it today. inputFromRows applies the same rule to rows
  // built without this loader.
  const promisedOrderIds = new Set(promises.map((p) => p.orderId));
  return {
    store,
    ledger,
    payees,
    dues,
    setAsides,
    gapLoans,
    pendingOrders: pendingMapped.filter((o) => !promisedOrderIds.has(o.id)),
    typicalOrderCents: typicalCents,
    promises,
  };
}

/** `readStoreRows`, read once per server request. */
export const loadStoreRows = cache((storeId: StoreId, today: IsoDate) => readStoreRows(storeId, today));

function pendingOrder(
  o: { id: string; number: number; totalCents: number; netCents?: number | null; riskHold?: boolean; failedAttempts?: number; placedOn: string },
  extra: { cleared: boolean; customerFirstSeenOn: string; customerPaidOrders: number },
): PendingOrder {
  // Not paid yet. UPI payments to a shop carry no fee, so the full amount is what would arrive.
  return {
    id: o.id,
    number: o.number,
    totalCents: o.totalCents,
    netCents: Math.max(0, o.totalCents - (o.netCents ?? 0)),
    riskHold: o.riskHold ?? false,
    failedAttempts: o.failedAttempts ?? 0,
    placedOn: o.placedOn,
    ...extra,
  };
}

type RowOf<K extends keyof StoreRows> = StoreRows[K] extends readonly (infer R)[] ? R : never;
interface SeedRows extends StoreRows {
  ledger: RowOf<"ledger">[];
  setAsides: RowOf<"setAsides">[];
}

/** The demo seed's rows in the shape the forecast reads. */
export function rowsFromSeed(seed: DemoSeed): SeedRows {
  return {
    store: seed.store,
    ledger: [...seed.ledgerEntries],
    payees: seed.payees,
    dues: seed.dues,
    setAsides: [],
    gapLoans: [],
    pendingOrders: seed.orders
      .filter((o) => o.status === "PENDING")
      .map((o) => {
        const customer = seed.customers.find((c) => c.id === o.customerId);
        const paidBefore = seed.orders.filter((x) => x.customerId === o.customerId && x.status === "PAID").length;
        return pendingOrder(o, { cleared: false, customerFirstSeenOn: customer?.firstSeenOn ?? o.placedOn, customerPaidOrders: paidBefore });
      }),
    typicalOrderCents: typicalOrderCents(seed.orders.filter((o) => o.status === "PAID").map((o) => o.totalCents)),
  };
}

export interface DemoScenario {
  /** Story step 3: Shubh Vivah Caterers pay their ₹48,000 wedding order today, by UPI, in full. */
  recovered?: boolean;
  /** Story step 5: keep this much a day back from the owner's transfers, from today until the day before the gap. */
  setAsideDailyCents?: Cents;
}

/** The demo store at a point in the story, worked out in memory from the seed. No database. */
export function demoScenarioRows(storeId: StoreId, today: IsoDate, scenario: DemoScenario = {}): StoreRows {
  const seed = buildDemoSeed(storeId, today, "run_preview");
  const rows = rowsFromSeed(seed);
  if (scenario.recovered) {
    const consenting = new Set(seed.customers.filter((c) => c.contactConsent).map((c) => c.id));
    const order = seed.orders.find((o) => o.status === "ABANDONED" && consenting.has(o.customerId));
    if (order) {
      rows.ledger.push({
        id: `${order.id}_recovered`,
        occurredOn: today,
        direction: "IN",
        amountCents: order.totalCents,
        category: "SALE",
        description: `Order #${order.number}, paid by UPI`,
        payeeId: null,
      });
    }
  }
  if (scenario.setAsideDailyCents) {
    const gap = forecastFrom(inputFromRows(rows, storeId, today)).firstShortfall;
    if (gap) rows.setAsides.push({ dailyAmountCents: scenario.setAsideDailyCents, startOn: today, endOn: addDays(gap.date, -1), forDate: gap.date });
  }
  return rows;
}
