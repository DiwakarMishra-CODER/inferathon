import type { Prisma } from "@/generated/prisma/client";
import type { Cents, IsoDate, StoreId } from "@/types";
import { addDays, dayOfMonth, eachDay, weekdayIndex } from "@/lib/shared/dates";
import { STORE_TIME_ZONE, zonedInstant } from "@/lib/shared/clock";
import { DEMO_CATALOG, DEMO_CUSTOMER_NAMES } from "./catalog";
import { createRandom } from "./prng";

/**
 * Builds one complete copy of Chashni Sweets, the demo mithai shop in Jaipur, as plain rows. Pure and deterministic:
 * the same storeId and date always give exactly the same rows (only demoRunId differs).
 * Everything here is SIMULATED. The numbers are tuned so the real forecast (lib/forecast) tells the demo story;
 * DEMO.md has the story and lib/forecast/demo-story.test.ts checks every number.
 */

export const DEMO_SEED_VERSION = 5;
const RANDOM_SEED = 20261203;

export const DEMO_STORE_SETTINGS = {
  name: "Chashni Sweets",
  minimumBalanceCents: 50_000_00, // ₹50,000
  tightMarginCents: 25_000_00, // tight = within ₹25,000 above the minimum
  /**
   * Balance at the start of DEMO_TODAY. The opening balance 90 days ago is worked back from this.
   * Tuned so Thu 10 Dec closes ₹7,000 below the ₹50,000 minimum: staff pay goes out on Mon 7 Dec, then rent and the
   * milk bill (₹95,000) land together on Thu 10 Dec.
   */
  balanceAtStartOfTodayCents: 67_968_47,
  historyDays: 90,
  futureDays: 35,
  whatYouSell: "Mithai, namkeen and festive gift boxes from a sweet shop in Jaipur, sold at the counter and to wedding caterers.",
  busySeasons: ["Diwali (October or November)", "Wedding season (November to February)", "Raksha Bandhan (August)"],
  focusLine: "Second bhatti before the wedding rush peaks",
} as const;

/** Phone and WhatsApp orders per weekday (0 = Sunday). About one day in three has one more or one fewer. */
const ORDERS_PER_WEEKDAY = [10, 6, 6, 6, 6, 6, 10] as const;
const ORDER_COUNT_WOBBLE = 0.3;
/** Walk-in counter sales (UPI QR and cash) per weekday, before a ±10% daily wobble. */
const COUNTER_SALES_PER_WEEKDAY: readonly Cents[] = [24_000_00, 15_000_00, 15_000_00, 15_000_00, 15_000_00, 15_000_00, 24_000_00];
const COUNTER_WOBBLE = 0.1;

/** A simulated UPI payment reference for an order: the request id and the bank's 12-digit UTR. */
const upiRefs = (orderNumber: number) => ({ upiRequestId: `SIM-UPI-${orderNumber}`, utr: `4${String(orderNumber).padStart(11, "0")}` });

export interface DemoSeed {
  store: Prisma.StoreCreateManyInput;
  products: Prisma.ProductCreateManyInput[];
  customers: Prisma.CustomerCreateManyInput[];
  payees: Prisma.PayeeCreateManyInput[];
  orders: Prisma.OrderCreateManyInput[];
  orderItems: Prisma.OrderItemCreateManyInput[];
  ledgerEntries: Prisma.LedgerEntryCreateManyInput[];
  dues: Prisma.DueCreateManyInput[];
  goals: Prisma.GoalCreateManyInput[];
  requests: Prisma.TeamRequestCreateManyInput[];
}

interface PayeePlan {
  key: string;
  name: string;
  label: string;
  kind: "SUPPLIER" | "BILL" | "OWNER_TRANSFER" | "LOAN";
  status: "DETECTED" | "CONFIRMED";
  typicalAmountCents: Cents;
  cadence: "EVERY_N_DAYS" | "MONTHLY" | "EVERY_N_WEEKS";
  intervalDays?: number;
  intervalWeeks?: number;
  /** EVERY_N_WEEKS: 0 = Sunday. */
  weekday?: number;
  dayOfMonth?: number;
  /** EVERY_N_DAYS: the next payment is this many days after today. */
  nextInDays?: number;
  upiId?: string;
  /** Taken automatically (a mandate), labelled "Auto-debit". */
  autoDebit?: boolean;
  /** Past payments differ from the typical amount by these whole rupees, in turn. Their median is 0, so the typical
   *  amount detection finds is exactly the plan's. */
  pastJitterRupees: readonly number[];
  category: "SUPPLIER" | "BILL" | "OWNER_TRANSFER" | "LOAN_REPAYMENT";
}

const FIXED = [0] as const;

/**
 * Who the shop pays. CONFIRMED payees (the bills) have their future dues written here. DETECTED payees (the milk
 * supplier and the soundbox rental) only have history: lib/forecast finds their pattern and projects their next
 * payments, and writes their dues when the owner confirms them.
 */
const PAYEES: readonly PayeePlan[] = [
  { key: "milk", name: "Doodhwala Dairy", label: "the milk bill", kind: "SUPPLIER", status: "DETECTED", typicalAmountCents: 60_000_00, cadence: "EVERY_N_DAYS", intervalDays: 10, nextInDays: 7, upiId: "doodhwala.dairy@sim", pastJitterRupees: [400, -600, 900, 0, -700, 500, 0, -300, 0], category: "SUPPLIER" },
  { key: "rent", name: "Shop rent", label: "rent", kind: "BILL", status: "CONFIRMED", typicalAmountCents: 35_000_00, cadence: "MONTHLY", dayOfMonth: 10, pastJitterRupees: FIXED, category: "BILL" },
  // The UPI soundbox's rental nobody wrote down: only in history, so Spot finds it.
  { key: "soundbox", name: "UPI soundbox", label: "the soundbox rental", kind: "BILL", status: "DETECTED", typicalAmountCents: 499_00, cadence: "MONTHLY", dayOfMonth: 13, autoDebit: true, pastJitterRupees: FIXED, category: "BILL" },
  // Ghee went up: ₹39,000 for the last three months, ₹42,000 from Fri 18 Dec (the price-rise alert finds it).
  { key: "ghee", name: "Ghee Shakkar Traders", label: "the ghee and sugar bill", kind: "SUPPLIER", status: "CONFIRMED", typicalAmountCents: 42_000_00, cadence: "MONTHLY", dayOfMonth: 18, upiId: "gheeshakkar.traders@sim", pastJitterRupees: [-3_000], category: "SUPPLIER" },
  { key: "electricity", name: "Electricity", label: "the electricity bill", kind: "BILL", status: "CONFIRMED", typicalAmountCents: 9_000_00, cadence: "MONTHLY", dayOfMonth: 5, autoDebit: true, pastJitterRupees: FIXED, category: "BILL" },
  { key: "gas", name: "Jwala Gas Agency", label: "the gas cylinders", kind: "SUPPLIER", status: "CONFIRMED", typicalAmountCents: 9_000_00, cadence: "EVERY_N_WEEKS", intervalWeeks: 1, weekday: 6, upiId: "jwala.gas@sim", pastJitterRupees: FIXED, category: "SUPPLIER" },
  { key: "loan", name: "Bhatti loan EMI", label: "the bhatti loan EMI", kind: "LOAN", status: "CONFIRMED", typicalAmountCents: 6_500_00, cadence: "MONTHLY", dayOfMonth: 15, autoDebit: true, pastJitterRupees: FIXED, category: "LOAN_REPAYMENT" },
  { key: "gst", name: "GST payment", label: "the GST payment", kind: "BILL", status: "CONFIRMED", typicalAmountCents: 14_000_00, cadence: "MONTHLY", dayOfMonth: 20, pastJitterRupees: FIXED, category: "BILL" },
  { key: "staff", name: "Staff pay", label: "staff pay", kind: "BILL", status: "CONFIRMED", typicalAmountCents: 90_000_00, cadence: "MONTHLY", dayOfMonth: 7, pastJitterRupees: FIXED, category: "BILL" },
];

/** Dates a payee is paid in [from, to], anchored so the story lines up (milk and rent on Thu 10 Dec). */
function scheduleFor(plan: PayeePlan, today: IsoDate, from: IsoDate, to: IsoDate): IsoDate[] {
  const days = eachDay(from, Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1));
  const every = (anchor: IsoDate, step: number) =>
    days.filter((d) => (((Date.parse(d) - Date.parse(anchor)) / 86_400_000) % step + step) % step === 0);
  switch (plan.cadence) {
    case "MONTHLY":
      return days.filter((d) => dayOfMonth(d) === plan.dayOfMonth);
    case "EVERY_N_DAYS":
      // The next milk bill is 7 days after today (Thu 10 Dec when today is Thu 3 Dec).
      return every(addDays(today, plan.nextInDays!), plan.intervalDays!);
    case "EVERY_N_WEEKS": {
      // On the plan's weekday: the first one on or after today, then every N weeks.
      const first = eachDay(today, 7).find((d) => weekdayIndex(d) === plan.weekday)!;
      return every(first, plan.intervalWeeks! * 7);
    }
  }
}

/** Neighbourhood households who buy on credit (khata) and settle at the end of the month: [name, item, quantity]. */
const KHATA: readonly (readonly [string, string, number])[] = [
  ["Anjali Verma", "jamun", 1], ["Pooja Sharma", "namkeen", 1], ["Suresh Meena", "ladoo", 1], ["Ritu Saini", "rasgulla", 1],
  ["Manoj Kumawat", "namkeen", 1], ["Sunita Choudhary", "jamun", 1], ["Lata Goyal", "ladoo", 1], ["Prakash Bairwa", "rasgulla", 1],
  ["Rekha Kanwar", "ghewar", 1], ["Sarla Devi", "namkeen", 1], ["Geeta Rawat", "jamun", 1], ["Hemant Sharma", "kaju", 1],
];

export function buildDemoSeed(storeId: StoreId, today: IsoDate, demoRunId: string): DemoSeed {
  const random = createRandom(RANDOM_SEED);
  const id = (kind: string, n: number | string) => `${storeId}_${kind}_${typeof n === "number" ? String(n).padStart(4, "0") : n}`;
  const historyStart = addDays(today, -DEMO_STORE_SETTINGS.historyDays);
  const yesterday = addDays(today, -1);
  const lastFutureDay = addDays(today, DEMO_STORE_SETTINGS.futureDays - 1);
  const at = (date: IsoDate, time: string) => zonedInstant(date, time, STORE_TIME_ZONE);

  // --- Products -------------------------------------------------------------
  const products: Prisma.ProductCreateManyInput[] = DEMO_CATALOG.map((item) => ({
    id: id("prod", item.key),
    storeId,
    sku: item.sku,
    name: item.name,
    description: item.description,
    priceCents: item.priceCents,
    costCents: item.costCents,
  }));
  const productId = (key: string) => id("prod", key);
  const catalogItem = (key: string) => DEMO_CATALOG.find((c) => c.key === key)!;

  // --- Customers ------------------------------------------------------------
  const customers: Prisma.CustomerCreateManyInput[] = [];
  const firstSeen = new Map<number, IsoDate>();
  const customerId = (n: number) => id("cust", n + 1);
  const addCustomer = (index: number, name: string, consent: boolean, seenOn: IsoDate) => {
    customers.push({
      id: customerId(index),
      storeId,
      name,
      email: `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}@example.com`,
      contactConsent: consent,
      firstSeenOn: seenOn,
    });
  };

  // --- Orders, items and sales history -------------------------------------
  const orders: Prisma.OrderCreateManyInput[] = [];
  const orderItems: Prisma.OrderItemCreateManyInput[] = [];
  const ledgerEntries: Prisma.LedgerEntryCreateManyInput[] = [];
  let orderNumber = 1001;
  let itemCount = 0;

  const addOrder = (input: {
    customerIndex: number;
    date: IsoDate;
    time: string;
    lines: { key: string; quantity: number }[];
    status: "ABANDONED" | "FAILED" | "PENDING" | "PAID";
    failedAttempts?: number;
    dueOn?: IsoDate;
  }) => {
    const number = orderNumber++;
    const orderId = id("ord", number);
    const total = input.lines.reduce((sum, l) => sum + catalogItem(l.key).priceCents * l.quantity, 0);
    const paid = input.status === "PAID";
    const refs = upiRefs(number);
    orders.push({
      id: orderId,
      storeId,
      number,
      customerId: customerId(input.customerIndex),
      status: input.status,
      placedOn: input.date,
      placedAt: at(input.date, input.time),
      totalCents: total,
      // UPI payments to a shop carry no fee: what arrives is the full amount.
      feeCents: paid ? 0 : null,
      netCents: paid ? total : null,
      failedAttempts: input.failedAttempts ?? 0,
      dueOn: input.dueOn ?? null,
      upiRequestId: paid ? refs.upiRequestId : null,
      utr: paid ? refs.utr : null,
      simulated: true,
    });
    for (const line of input.lines) {
      orderItems.push({
        id: id("item", ++itemCount),
        storeId,
        orderId,
        productId: productId(line.key),
        quantity: line.quantity,
        unitPriceCents: catalogItem(line.key).priceCents,
      });
    }
    if (paid) {
      ledgerEntries.push({
        id: id("led", `sale_${number}`),
        storeId,
        occurredOn: input.date,
        direction: "IN",
        amountCents: total,
        category: "SALE",
        description: `Order #${number}, paid by UPI`,
        orderId,
        paymentRef: refs.utr,
        simulated: true,
      });
    }
    return number;
  };

  for (const date of eachDay(historyStart, DEMO_STORE_SETTINGS.historyDays)) {
    // Walk-in customers at the counter, paid by UPI QR or cash: one line a day, like the owner's day-book.
    const base = COUNTER_SALES_PER_WEEKDAY[weekdayIndex(date)]!;
    const counter = Math.round((base * (1 - COUNTER_WOBBLE + 2 * COUNTER_WOBBLE * random.next())) / 100) * 100;
    ledgerEntries.push({
      id: id("led", `counter_${date}`),
      storeId,
      occurredOn: date,
      direction: "IN",
      amountCents: counter,
      category: "SALE",
      description: "Counter sales, UPI and cash",
      simulated: true,
    });

    // Phone and WhatsApp orders, paid by UPI.
    const wobble = random.next() < ORDER_COUNT_WOBBLE ? (random.next() < 0.5 ? -1 : 1) : 0;
    const count = Math.max(0, ORDERS_PER_WEEKDAY[weekdayIndex(date)]! + wobble);
    for (let i = 0; i < count; i++) {
      const customerIndex = random.int(1, DEMO_CUSTOMER_NAMES.length - 1);
      if (!firstSeen.has(customerIndex)) firstSeen.set(customerIndex, date);
      const first = random.weighted(DEMO_CATALOG);
      const lines = [{ key: first.key, quantity: 1 }];
      if (random.next() < 0.28) {
        const extra = random.weighted(DEMO_CATALOG);
        if (extra.key !== first.key) lines.push({ key: extra.key, quantity: 1 });
      }
      const time = `${String(random.int(9, 21)).padStart(2, "0")}:${String(random.int(0, 59)).padStart(2, "0")}`;
      addOrder({ customerIndex, date, time, lines, status: "PAID" });
    }
  }

  // History customers, in name order; anyone who never ordered still gets a first-seen date.
  DEMO_CUSTOMER_NAMES.forEach((name, index) => {
    const consent = index % 9 !== 4; // a few customers never allowed contact
    addCustomer(index, name, consent, firstSeen.get(index) ?? historyStart);
  });
  const customerIndex = (name: string) => {
    const i = DEMO_CUSTOMER_NAMES.indexOf(name);
    if (i < 0) throw new Error(`No demo customer ${name}`);
    return i;
  };

  // --- The story's open orders (after the history) ---------------------------
  // Shubh Vivah Caterers' 40 kg of wedding mithai: delivered on Mon 23 Nov, ₹48,000 due on Tue 1 Dec, not paid yet.
  // Consent given, so tmrw may remind them.
  const caterer = customerIndex("Shubh Vivah Caterers");
  customers[caterer]!.firstSeenOn = historyStart;
  addOrder({ customerIndex: caterer, date: addDays(today, -10), time: "11:30", lines: [{ key: "wedding", quantity: 40 }], status: "ABANDONED", dueOn: addDays(today, -2) });
  // Twelve households on the shop's khata (credit book), settling at the end of the month.
  KHATA.forEach(([name, key, quantity], i) => {
    addOrder({ customerIndex: customerIndex(name), date: addDays(today, -(1 + i)), time: "19:10", lines: [{ key, quantity }], status: "ABANDONED", dueOn: addDays(today, 28) });
  });
  // An unpaid order from a customer who did not allow contact (Guard rule 2 blocks a reminder).
  const kavita = customerIndex("Kavita Joshi");
  customers[kavita]!.contactConsent = false;
  addOrder({ customerIndex: kavita, date: yesterday, time: "10:15", lines: [{ key: "jamun", quantity: 1 }], status: "ABANDONED" });
  // Brand-new buyers for the risk check.
  const rohit = DEMO_CUSTOMER_NAMES.length;
  addCustomer(rohit, "Rohit Malhotra", true, yesterday);
  addOrder({ customerIndex: rohit, date: yesterday, time: "23:58", lines: [{ key: "giftbox", quantity: 20 }], status: "PENDING" });
  const aman = DEMO_CUSTOMER_NAMES.length + 1;
  addCustomer(aman, "Aman Gill", true, yesterday);
  addOrder({ customerIndex: aman, date: yesterday, time: "21:10", lines: [{ key: "rasgulla", quantity: 2 }], status: "FAILED", failedAttempts: 3 });
  // A regular customer suddenly ordering fifteen boxes of kaju katli: an unusual amount for the risk check.
  addOrder({ customerIndex: customerIndex("Rakesh Gupta"), date: yesterday, time: "22:41", lines: [{ key: "kaju", quantity: 15 }], status: "PENDING" });
  // Shubh Vivah's second, smaller order: 10 gift boxes for an engagement (sagai), ₹12,000 due Mon 14 Dec. With two
  // unpaid orders, "woh shaadi wala order" needs SIE's reranker to find the wedding one. Added last, so no other order
  // number changes.
  addOrder({ customerIndex: caterer, date: addDays(today, -3), time: "16:20", lines: [{ key: "giftbox", quantity: 10 }], status: "ABANDONED", dueOn: addDays(today, 11) });

  // --- Payees, past payments, future dues ------------------------------------
  const payees: Prisma.PayeeCreateManyInput[] = PAYEES.map((p) => ({
    id: id("payee", p.key),
    storeId,
    name: p.name,
    label: p.label,
    kind: p.kind,
    status: p.status,
    typicalAmountCents: p.typicalAmountCents,
    cadence: p.cadence,
    intervalDays: p.intervalDays ?? null,
    intervalWeeks: p.intervalWeeks ?? null,
    weekday: p.weekday ?? null,
    dayOfMonth: p.dayOfMonth ?? null,
    upiId: p.upiId ?? null,
    autoDebit: p.autoDebit ?? false,
  }));

  const dues: Prisma.DueCreateManyInput[] = [];
  for (const plan of PAYEES) {
    scheduleFor(plan, today, historyStart, yesterday).forEach((date, i) => {
      ledgerEntries.push({
        id: id("led", `${plan.key}_${date}`),
        storeId,
        occurredOn: date,
        direction: "OUT",
        amountCents: plan.typicalAmountCents + plan.pastJitterRupees[i % plan.pastJitterRupees.length]! * 100,
        category: plan.category,
        description: plan.name,
        payeeId: id("payee", plan.key),
        simulated: true,
      });
    });
    if (plan.status !== "CONFIRMED") continue;
    for (const date of scheduleFor(plan, today, today, lastFutureDay)) {
      dues.push({
        id: id("due", `${plan.key}_${date}`),
        storeId,
        payeeId: id("payee", plan.key),
        dueOn: date,
        amountCents: plan.typicalAmountCents,
        status: "SCHEDULED",
        simulated: false,
      });
    }
  }

  // --- Lakshmi's moves to her savings ------------------------------------------------
  // The shop makes about ₹3 lakh a month more than it spends; now and then Lakshmi moves some to her own savings
  // account. Irregular dates and amounts, with no payee, so the forecast never projects them as a regular payment.
  const SAVINGS: readonly [daysAgo: number, cents: Cents][] = [
    [84, 2_20_000_00], [69, 1_60_000_00], [55, 2_40_000_00], [41, 1_80_000_00], [27, 2_50_000_00], [13, 1_90_000_00], [4, 2_00_000_00],
  ];
  for (const [daysAgo, cents] of SAVINGS) {
    const date = addDays(today, -daysAgo);
    ledgerEntries.push({
      id: id("led", `savings_${date}`),
      storeId,
      occurredOn: date,
      direction: "OUT",
      amountCents: cents,
      category: "OWNER_TRANSFER",
      description: "Transfer to Lakshmi's savings account",
      simulated: true,
    });
  }

  // --- The opening balance ---------------------------------------------------------
  // Worked back from the balance wanted at the start of today, so the story's numbers hold exactly.
  const historyNet = ledgerEntries.reduce((sum, e) => sum + (e.direction === "IN" ? e.amountCents : -e.amountCents), 0);
  const openingBalanceCents = DEMO_STORE_SETTINGS.balanceAtStartOfTodayCents - historyNet;

  ledgerEntries.sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : a.id.localeCompare(b.id)));

  const store: Prisma.StoreCreateManyInput = {
    id: storeId,
    name: DEMO_STORE_SETTINGS.name,
    currency: "INR",
    timezone: STORE_TIME_ZONE,
    minimumBalanceCents: DEMO_STORE_SETTINGS.minimumBalanceCents,
    tightMarginCents: DEMO_STORE_SETTINGS.tightMarginCents,
    openingBalanceCents,
    openingBalanceOn: historyStart,
    whatYouSell: DEMO_STORE_SETTINGS.whatYouSell,
    supplierPaymentMethod: "UPI",
    busySeasons: [...DEMO_STORE_SETTINGS.busySeasons],
    focusLine: DEMO_STORE_SETTINGS.focusLine,
    demoRunId,
    isDemo: true,
    demoDate: today,
  };

  // --- Want to do, and the team's requests -----------------------------------------------
  // The bhatti fund already has ₹32,000 put aside (inside the shop's balance). Lakshmi would like it by Sat 19 Dec.
  const goals: Prisma.GoalCreateManyInput[] = [
    { id: id("goal", "bhatti"), storeId, title: "Second bhatti for wedding orders", amountCents: 1_20_000_00, savedCents: 32_000_00, wantedOn: addDays(today, 16) },
    { id: id("goal", "fair"), storeId, title: "Stall at the Jaipur winter food fair", amountCents: 30_000_00, savedCents: 0, wantedOn: addDays(today, 31) },
    { id: id("goal", "sankranti"), storeId, title: "Makar Sankranti til-ladoo gift boxes", amountCents: 45_000_00, savedCents: 0, wantedOn: addDays(today, 37) },
  ];
  // Requests that would otherwise be WhatsApp messages, in the words people actually use. Three are about the kadhai.
  const requests: Prisma.TeamRequestCreateManyInput[] = [
    { id: id("req", 1), storeId, fromName: "Mohan", fromRole: "Head halwai", text: "Badi kadhai ka handle toot gaya, nayi kadhai chahiye.", topic: "kadhai", receivedOn: addDays(today, -6) },
    { id: id("req", 2), storeId, fromName: "Doodhwala Dairy", fromRole: "Milk supplier", text: "Is baar ka hisaab ₹60,000 hai, Thursday tak bhej dena.", topic: null, receivedOn: addDays(today, -2) },
    { id: id("req", 3), storeId, fromName: "Mohan", fromRole: "Head halwai", text: "Kadhai mein phir crack aa gaya, ghee leak ho raha hai.", topic: "kadhai", receivedOn: addDays(today, -3) },
    { id: id("req", 4), storeId, fromName: "Mohan", fromRole: "Head halwai", text: "Shaadi ke orders ke liye Saturday se do helper chahiye.", topic: null, receivedOn: addDays(today, -1) },
    { id: id("req", 5), storeId, fromName: "Raju", fromRole: "Counter staff", text: "Wedding season hai, ek aur badi kadhai le lo, ek se kaam nahi chalega.", topic: "kadhai", receivedOn: addDays(today, -1) },
  ];

  return { store, products, customers, payees, orders, orderItems, ledgerEntries, dues, goals, requests };
}
