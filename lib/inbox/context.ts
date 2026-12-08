import type { Cents, Due, Forecast, IsoDate, OrderStatus, RecurringPayee, StoreId } from "@/types";
import { buildDemoSeed } from "@/lib/demo";
import { getDues, getForecast, getRecurringPayees, previewAdjustments, previewDemoStore, type Adjustment } from "@/lib/forecast";
import { todayForStore } from "@/lib/shared/clock";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { shopUpiIdFor } from "@/lib/shared/upi-id";
import type { OpenCredit } from "./credits";
import { normalizeUtr } from "./documents";
import type { PriceListItem } from "./order";
import type { Contact } from "./people";

/**
 * What the agent checks a message against, read by code: the shop's suppliers and bills, the payments coming up, the
 * customers with unpaid orders, the staff, the UPI records, and the forecast (with a "what if" for any change).
 * From the database; without one, the demo shop's seed, worked out in memory.
 */

export interface OpenOrder {
  id: string;
  number: number;
  customerId: string;
  customerName: string;
  totalCents: Cents;
  receivedCents: Cents;
  dueOn: IsoDate | null;
  status: OrderStatus;
  /** What was ordered, so a message like "woh shaadi wala order" can be matched to it by meaning. */
  lines: { sku: string; name: string; quantity: number }[];
}

export interface PaidOrder {
  orderId: string;
  orderNumber: number;
  orderTotalCents: Cents;
  totalReceivedCents: Cents;
  paymentAmountCents: Cents;
  amountCents: Cents;
  /** Who paid it, so a UTR sent by someone else is caught as reused. */
  customerId: string;
  customerName: string;
  paidOn: IsoDate;
}

export interface PaidOrderHistory {
  customerId: string;
  orderNumber: number;
  totalCents: Cents;
  dueOn: IsoDate;
  paidOn: IsoDate;
}

/**
 * A promise already counted for an obligation, as the shop's records stand now. `amountCents` is
 * what is still to come under it (promised minus verified allocations, the amount the forecast
 * counts); `promisedAmountCents` is the full commitment. The pipeline uses these to tell a
 * re-promise of the same outstanding (a revision of this promise) from a new instalment.
 */
export interface OpenPromiseRecord {
  id: string;
  obligationId: string | null;
  obligationType: string | null;
  amountCents: Cents;
  promisedAmountCents: Cents;
  date: IsoDate;
  version: number;
  status: string;
}

export interface InboxContext {
  /** Visitor's store id, when known; used for store-scoped evidence retrieval. */
  storeId?: StoreId;
  /** This copy's demo run: earlier messages saved for SIE search are looked up within it. Unset without a database. */
  demoRunId?: string | null;
  today: IsoDate;
  shopName: string;
  /** Where customers pay the shop: a payment screenshot must show this as "paid to". */
  shopUpiId: string;
  contacts: Contact[];
  payees: RecurringPayee[];
  /** Payments from today on, including the next one of each found payee. */
  dues: Due[];
  openOrders: OpenOrder[];
  /** Paid orders with a recorded due date and sale date, used to identify late payments. */
  paidOrderHistory: PaidOrderHistory[];
  /** Promises already counted for unpaid obligations (OPEN / PARTIALLY_FULFILLED), newest records included. */
  openPromises?: OpenPromiseRecord[];
  /** The shop's price list: an order read from a message is priced from it, by code. */
  products: PriceListItem[];
  /** Customers who agreed to payment reminders (Guard rule 2). */
  remindersAllowed: ReadonlySet<string>;
  /** Money suppliers promised to take off their next bill, not yet seen on one. */
  supplierCredits: OpenCredit[];
  /** A UPI payment recorded with this UTR, or null when the shop's records have none. */
  findPaidByUtr(utr: string): Promise<PaidOrder | null>;
  forecast: Forecast;
  /** The forecast as it would be after these changes. Nothing is saved. */
  preview(adjustments: readonly Adjustment[]): Promise<Forecast>;
}

const OPEN: OrderStatus[] = ["ABANDONED", "FAILED", "PENDING", "PARTIALLY_PAID"];

function staffFrom(requests: { fromName: string; fromRole: string }[], team: { id: string; name: string; role: string }[]): Contact[] {
  const staff = new Map<string, Contact>();
  for (const t of team) staff.set(t.name.toLowerCase(), { kind: "STAFF", id: t.id, name: t.name, role: t.role });
  for (const r of requests) {
    if (!/supplier/i.test(r.fromRole) && !staff.has(r.fromName.toLowerCase())) {
      staff.set(r.fromName.toLowerCase(), { kind: "STAFF", id: `staff_${r.fromName.toLowerCase().replace(/\W+/g, "_")}`, name: r.fromName, role: r.fromRole });
    }
  }
  return [...staff.values()];
}

function suppliersFrom(payees: RecurringPayee[]): Contact[] {
  return payees.filter((p) => p.kind === "SUPPLIER" || p.kind === "BILL").map((p) => ({ kind: "SUPPLIER" as const, id: p.id, name: p.name, role: null }));
}

/** The demo shop, worked out in memory: the tests and a database-less run use it. */
export function demoInboxContext(): InboxContext {
  const store = previewDemoStore();
  const day = store.today;
  const seed = buildDemoSeed("st_preview", day, "run_preview");
  const customers = new Map(seed.customers.map((c) => [c.id, c]));
  const productById = new Map(seed.products.map((p) => [p.id, p]));
  const linesOf = (orderId: string) =>
    seed.orderItems.filter((i) => i.orderId === orderId).map((i) => ({ sku: productById.get(i.productId)?.sku ?? "", name: productById.get(i.productId)?.name ?? "An item", quantity: i.quantity }));
  const openOrders: OpenOrder[] = seed.orders
    .filter((o) => OPEN.includes(o.status as OrderStatus))
    .map((o) => ({ id: o.id, number: o.number, customerId: o.customerId, customerName: customers.get(o.customerId)?.name ?? "A customer", totalCents: o.totalCents, receivedCents: o.netCents ?? 0, dueOn: o.dueOn ?? null, status: o.status as OrderStatus, lines: linesOf(o.id) }));
  const paid = seed.orders.filter((o) => o.status === "PAID" && o.utr);
  const paidOnByOrder = new Map<string, IsoDate>();
  for (const entry of seed.ledgerEntries) {
    if (entry.orderId && entry.category === "SALE" && entry.direction === "IN") {
      const current = paidOnByOrder.get(entry.orderId);
      if (!current || entry.occurredOn > current) paidOnByOrder.set(entry.orderId, entry.occurredOn);
    }
  }
  const paidOrderHistory: PaidOrderHistory[] = seed.orders.flatMap((order) => {
    const paidOn = paidOnByOrder.get(order.id);
    return order.status === "PAID" && order.dueOn && paidOn
      ? [{ customerId: order.customerId, orderNumber: order.number, totalCents: order.totalCents, dueOn: order.dueOn, paidOn }]
      : [];
  });
  return {
    storeId: "st_preview",
    today: day,
    shopName: seed.store.name,
    shopUpiId: shopUpiIdFor(seed.store.name),
    contacts: [
      ...suppliersFrom(store.payees),
      ...seed.customers.map((c) => ({ kind: "CUSTOMER" as const, id: c.id, name: c.name, role: null })),
      ...staffFrom(seed.requests, []),
    ],
    payees: store.payees,
    dues: store.dues,
    openOrders,
    paidOrderHistory,
    openPromises: [],
    products: seed.products.filter((p) => p.active !== false).map((p) => ({ id: p.id, sku: p.sku, name: p.name, priceCents: p.priceCents })),
    remindersAllowed: new Set(seed.customers.filter((c) => c.contactConsent).map((c) => c.id)),
    supplierCredits: [],
    async findPaidByUtr(utr) {
      const target = normalizeUtr(utr);
      const o = paid.find((x) => x.utr !== undefined && x.utr !== null && normalizeUtr(x.utr) === target);
      return o ? { orderId: o.id, orderNumber: o.number, orderTotalCents: o.totalCents, totalReceivedCents: o.netCents ?? o.totalCents, paymentAmountCents: o.netCents ?? o.totalCents, amountCents: o.netCents ?? o.totalCents, customerId: o.customerId, customerName: customers.get(o.customerId)?.name ?? "A customer", paidOn: o.placedOn } : null;
    },
    forecast: store.forecast,
    async preview(adjustments) {
      return store.preview(adjustments);
    },
  };
}

/** This visitor's shop. */
export async function loadInboxContext(storeId: StoreId): Promise<InboxContext> {
  if (!isDatabaseConfigured()) return demoInboxContext();
  const db = getDb();
  const [store, payees, dues, forecast, customers, orders, paidOrderRows, team, requests, products, credits] = await Promise.all([
    db.store.findUnique({ where: { id: storeId }, select: { name: true, demoRunId: true } }),
    getRecurringPayees(storeId),
    getDues(storeId),
    getForecast(storeId),
    db.customer.findMany({ where: { storeId }, select: { id: true, name: true, contactConsent: true } }),
    db.order.findMany({
      where: { storeId, status: { in: OPEN } },
      include: { customer: { select: { name: true } }, items: { select: { quantity: true, product: { select: { sku: true, name: true } } } } },
      orderBy: { number: "asc" },
    }),
    db.order.findMany({
      where: { storeId, status: "PAID", dueOn: { not: null } },
      select: {
        customerId: true,
        number: true,
        totalCents: true,
        dueOn: true,
        ledgerEntries: {
          where: { storeId, category: "SALE", direction: "IN" },
          select: { occurredOn: true },
          orderBy: { occurredOn: "desc" },
          take: 1,
        },
      },
    }),
    db.teamMember.findMany({ where: { storeId }, select: { id: true, name: true, role: true } }),
    db.teamRequest.findMany({ where: { storeId }, select: { fromName: true, fromRole: true } }),
    db.product.findMany({ where: { storeId, active: true }, select: { id: true, sku: true, name: true, priceCents: true }, orderBy: { sku: "asc" } }),
    db.supplierCredit.findMany({ where: { storeId, status: "PROMISED" }, orderBy: { createdAt: "asc" } }),
  ]);
  const shopName = store?.name ?? "Your shop";
  // Promises already counted, with what is still to come under each (verified allocations only),
  // so a re-promise can be told from a new instalment and Keep can re-check the version it read.
  const openPromiseRows = await db.promise.findMany({
    where: { storeId, status: { in: ["OPEN", "PARTIALLY_FULFILLED"] } },
    select: { id: true, obligationId: true, obligationType: true, promisedAmountCents: true, promisedDate: true, version: true, status: true },
    orderBy: { createdAt: "asc" },
  });
  const openAllocations = openPromiseRows.length
    ? await db.settlementAllocation.findMany({ where: { storeId, promiseId: { in: openPromiseRows.map((p) => p.id) }, Settlement: { verified: true } }, select: { promiseId: true, amountCents: true } })
    : [];
  const allocatedByPromise = new Map<string, Cents>();
  for (const row of openAllocations) {
    if (row.promiseId) allocatedByPromise.set(row.promiseId, ((allocatedByPromise.get(row.promiseId) ?? 0) + row.amountCents) as Cents);
  }
  const openPromises: OpenPromiseRecord[] = openPromiseRows.map((p) => ({
    id: p.id,
    obligationId: p.obligationId,
    obligationType: p.obligationType,
    amountCents: Math.max(0, p.promisedAmountCents - (allocatedByPromise.get(p.id) ?? 0)) as Cents,
    promisedAmountCents: p.promisedAmountCents as Cents,
    date: p.promisedDate as IsoDate,
    version: p.version,
    status: p.status,
  }));
  return {
    today: await todayForStore(storeId),
    storeId,
    demoRunId: store?.demoRunId ?? null,
    shopName,
    shopUpiId: shopUpiIdFor(shopName),
    contacts: [...suppliersFrom(payees), ...customers.map((c) => ({ kind: "CUSTOMER" as const, id: c.id, name: c.name, role: null })), ...staffFrom(requests, team)],
    payees,
    dues,
    openOrders: orders.map((o) => ({ id: o.id, number: o.number, customerId: o.customerId, customerName: o.customer.name, totalCents: o.totalCents, receivedCents: o.netCents ?? 0, dueOn: o.dueOn, status: o.status, lines: o.items.map((i) => ({ sku: i.product.sku, name: i.product.name, quantity: i.quantity })) })),
    paidOrderHistory: paidOrderRows.flatMap((order) => {
      const paidOn = order.ledgerEntries[0]?.occurredOn;
      return order.dueOn && paidOn
        ? [{ customerId: order.customerId, orderNumber: order.number, totalCents: order.totalCents, dueOn: order.dueOn, paidOn }]
        : [];
    }),
    openPromises,
    products,
    remindersAllowed: new Set(customers.filter((c) => c.contactConsent).map((c) => c.id)),
    supplierCredits: credits.map((c) => ({ id: c.id, payeeId: c.payeeId, payeeName: c.payeeName, amountCents: c.amountCents, reason: c.reason, promisedOn: c.promisedOn })),
    async findPaidByUtr(utr) {
      // References are compared normalised (case, spaces, hyphens): an exact hit first, then the same
      // normalised comparison in code over this store's paid attempts, bounded to the most recent ones.
      const target = normalizeUtr(utr);
      let attempt = await db.paymentAttempt.findFirst({ where: { storeId, utr, status: "PAID" }, include: { order: { include: { customer: { select: { name: true } } } } } });
      if (!attempt || !attempt.utr || normalizeUtr(attempt.utr) !== target) {
        const rows = await db.paymentAttempt.findMany({
          where: { storeId, status: "PAID", utr: { not: null } },
          include: { order: { include: { customer: { select: { name: true } } } } },
          orderBy: { createdAt: "desc" },
          take: 500,
        });
        attempt = rows.find((r) => r.utr !== null && normalizeUtr(r.utr) === target) ?? null;
      }
      if (!attempt || attempt.netCents === null) {
        // Seeded/demo paid orders carry their UTR on the Order itself, with no PaymentAttempt row.
        const paidOrder = await (async () => {
          const exact = await db.order.findFirst({
            where: { storeId, utr, netCents: { not: null } },
            include: { customer: { select: { name: true } } },
          });
          if (exact && exact.utr && normalizeUtr(exact.utr) === target) return exact;
          const rows = await db.order.findMany({
            where: { storeId, utr: { not: null }, netCents: { not: null } },
            include: { customer: { select: { name: true } } },
            orderBy: { placedAt: "desc" },
            take: 500,
          });
          return rows.find((r) => r.utr !== null && normalizeUtr(r.utr) === target) ?? null;
        })().catch(() => null);
        if (!paidOrder) return null;
        const paidCents = paidOrder.netCents ?? paidOrder.totalCents;
        return {
          orderId: paidOrder.id,
          orderNumber: paidOrder.number,
          orderTotalCents: paidOrder.totalCents,
          totalReceivedCents: paidCents,
          paymentAmountCents: paidCents,
          amountCents: paidCents,
          customerId: paidOrder.customerId,
          customerName: paidOrder.customer.name,
          paidOn: paidOrder.placedOn,
        };
      }
      const order = attempt.order;
      return {
        orderId: order.id,
        orderNumber: order.number,
        orderTotalCents: order.totalCents,
        totalReceivedCents: order.netCents ?? attempt.netCents,
        paymentAmountCents: attempt.netCents,
        amountCents: attempt.netCents,
        customerId: order.customerId,
        customerName: order.customer.name,
        paidOn: order.placedOn,
      };
    },
    forecast,
    async preview(adjustments) {
      return (await previewAdjustments(storeId, adjustments)).after;
    },
  };
}
