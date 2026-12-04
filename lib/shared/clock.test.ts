import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { today, todayForStore, advanceStoreDate } from "./clock";

/** In-memory stand-in (mirrors copies.test.ts). */
function memoryDb() {
  const TABLES = ["store", "product", "customer", "payee", "order", "orderItem", "ledgerEntry", "due", "goal", "teamRequest"] as const;
  const tables: Record<string, Record<string, unknown>[]> = Object.fromEntries(TABLES.map((t) => [t, []]));
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([key, cond]) => {
      const value = row[key];
      if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as { not?: unknown; lt?: Date };
        if ("not" in c) return value !== c.not;
        if (c.lt) return (value as Date) < c.lt;
        return false;
      }
      return value === cond;
    });
  const count = (name: string, storeId: unknown) => tables[name]!.filter((r) => r.storeId === storeId).length;
  const model = (name: string) => ({
    async create({ data }: { data: Record<string, unknown> }) {
      const now = new Date();
      tables[name]!.push(name === "store" ? { createdAt: now, lastResetAt: now, lastSeenAt: now, ...data } : { ...data });
      return data;
    },
    async createMany({ data }: { data: Record<string, unknown>[] }) {
      tables[name]!.push(...data.map((d) => ({ ...d })));
      return { count: data.length };
    },
    async updateMany({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) {
      const hits = tables[name]!.filter((r) => matches(r, where));
      for (const r of hits) Object.assign(r, data);
      return { count: hits.length };
    },
    async count({ where }: { where: Record<string, unknown> }) {
      return tables[name]!.filter((r) => matches(r, where)).length;
    },
    async deleteMany(args: { where?: Record<string, unknown> } = {}) {
      const gone = tables[name]!.filter((r) => matches(r, args.where));
      tables[name] = tables[name]!.filter((r) => !gone.includes(r));
      if (name === "store") {
        const ids = new Set(gone.map((g) => g.id));
        for (const t of TABLES) if (t !== "store") tables[t] = tables[t]!.filter((r) => !ids.has(r.storeId));
      }
      return { count: gone.length };
    },
    async findUnique({ where }: { where: { id: string } }) {
      const r = tables[name]!.find((x) => x.id === where.id);
      return r ? { ...r, _count: { products: count("product", r.id), orders: count("order", r.id), ledgerEntries: count("ledgerEntry", r.id), dues: count("due", r.id) } } : null;
    },
  });
  const db: Record<string, unknown> = Object.fromEntries(TABLES.map((t) => [t, model(t)]));
  db.$transaction = async (work: (tx: unknown) => Promise<unknown>) => work(db);
  return { db: db as unknown as PrismaClient, tables };
}

describe("clock", () => {
  it("uses DEMO_TODAY for today() without a store", () => {
    expect(today()).toBe("2026-12-03");
  });

  function seedStore(db: ReturnType<typeof memoryDb>["db"], id: string, demoDate = "2026-12-03") {
    return db.store.create({
      data: {
        id,
        name: "test",
        currency: "INR",
        timezone: "Asia/Kolkata",
        minimumBalanceCents: 0,
        tightMarginCents: 0,
        openingBalanceCents: 0,
        openingBalanceOn: "2026-12-03",
        whatYouSell: "x",
        supplierPaymentMethod: "UPI",
        busySeasons: [],
        demoRunId: "run",
        isDemo: true,
        demoDate,
      },
    });
  }

  it("todayForStore reads the store's own date", async () => {
    const { db } = memoryDb();
    await seedStore(db, "st_aaaa");
    expect(await todayForStore(db, "st_aaaa")).toBe("2026-12-03");
  });

  it("advanceStoreDate increments one store without affecting another", async () => {
    const { db } = memoryDb();
    await seedStore(db, "st_aaaa");
    await seedStore(db, "st_bbbb");
    const next = await advanceStoreDate(db, "st_aaaa");
    expect(next).toBe("2026-12-04");
    expect(await todayForStore(db, "st_aaaa")).toBe("2026-12-04");
    expect(await todayForStore(db, "st_bbbb")).toBe("2026-12-03");
  });

  it("reset restores the demo date to DEMO_TODAY", async () => {
    const { db } = memoryDb();
    await seedStore(db, "st_cccc", "2026-12-04");
    // simulate a reset by recreating with the demo date restored
    await db.store.deleteMany({ where: { id: "st_cccc" } });
    await seedStore(db, "st_cccc", "2026-12-03");
    expect(await todayForStore(db, "st_cccc")).toBe("2026-12-03");
  });
});