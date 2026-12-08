import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { startLeaseHeartbeat, verifyPromiseWith } from "./index";

/**
 * verifyPromiseWith against a fake database, in the executor.test.ts style: the promise row, its settlement
 * allocations and its history are plain objects whose updateMany honours the where clause (id, storeId,
 * status, version), so a stale load really does match nothing.
 */

interface FakePromise {
  id: string;
  storeId: string;
  promisedAmountCents: number;
  promisedDate: string;
  status: string;
  version: number;
}

function fakeDb(
  promise: FakePromise,
  allocations: { promiseId: string; amountCents: number; verified?: boolean }[] = [],
  options: { failHistory?: boolean } = {},
) {
  const history: Array<Record<string, unknown>> = [];
  // What findFirst hands back can lag the stored row (a concurrent settlement), so tests can freeze the load.
  let loadedVersion = promise.version;
  let lastAggregateWhere: Record<string, unknown> | undefined;
  const row = { ...promise };
  const db = {
    promise: {
      findFirst: async () => ({ ...row, version: loadedVersion }),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const statusIn = (where.status as { in?: string[] } | undefined)?.in;
        const matches =
          where.id === row.id &&
          where.storeId === row.storeId &&
          (statusIn ? statusIn.includes(row.status) : true) &&
          (where.version === undefined || where.version === row.version);
        if (!matches) return { count: 0 };
        row.status = data.status as string;
        row.version += 1;
        return { count: 1 };
      },
    },
    settlementAllocation: {
      aggregate: async ({ where }: { where: Record<string, unknown> }) => {
        lastAggregateWhere = where;
        const verifiedOnly = (where.Settlement as { verified?: unknown } | undefined)?.verified === true;
        return {
          _sum: {
            amountCents: allocations
              .filter((a) => a.promiseId === row.id && (!verifiedOnly || a.verified !== false))
              .reduce((sum, a) => sum + a.amountCents, 0),
          },
        };
      },
    },
    promiseHistory: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (options.failHistory) throw new Error("history write failed");
        history.push(data);
        return data;
      },
    },
    // Interactive transaction with snapshot rollback, minimal for the guarded-write path.
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = { status: row.status, version: row.version, historyLength: history.length };
      try {
        return await fn(db);
      } catch (error) {
        row.status = snapshot.status;
        row.version = snapshot.version;
        history.length = snapshot.historyLength;
        throw error;
      }
    },
  } as unknown as PrismaClient;
  return {
    db,
    row,
    history,
    freezeLoadAt(version: number) {
      loadedVersion = version;
    },
    aggregateWhere: () => lastAggregateWhere,
  };
}

const open = (overrides: Partial<FakePromise> = {}): FakePromise => ({
  id: "pr_1",
  storeId: "st_test",
  promisedAmountCents: 100_00,
  promisedDate: "2026-12-01",
  status: "OPEN",
  version: 3,
  ...overrides,
});

describe("verifyPromiseWith guarded write", () => {
  it("marks an overdue OPEN promise NOT_SEEN_YET, bumps its version and writes history", async () => {
    const { db, row, history } = fakeDb(open());
    await expect(verifyPromiseWith(db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(true);
    expect(row.status).toBe("NOT_SEEN_YET");
    expect(row.version).toBe(4);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ promiseId: "pr_1", storeId: "st_test", revisionType: "MISSED_DEADLINE" });
  });

  it("writes nothing and records no history when the promise changed since it was loaded", async () => {
    const { db, row, history, freezeLoadAt } = fakeDb(open());
    freezeLoadAt(2); // loaded at version 2, stored row is at version 3: someone else wrote first
    await expect(verifyPromiseWith(db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(false);
    expect(row.status).toBe("OPEN");
    expect(row.version).toBe(3);
    expect(history).toHaveLength(0);
  });

  it("marks an overdue PARTIALLY_FULFILLED promise with a remainder still owed, keeping its allocations", async () => {
    const { db, row, history } = fakeDb(open({ status: "PARTIALLY_FULFILLED" }), [{ promiseId: "pr_1", amountCents: 40_00 }]);
    await expect(verifyPromiseWith(db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(true);
    expect(row.status).toBe("NOT_SEEN_YET");
    expect(history).toHaveLength(1);
  });

  it("leaves a promise alone when what was allocated covers what was promised", async () => {
    const { db, row, history } = fakeDb(open({ status: "PARTIALLY_FULFILLED" }), [{ promiseId: "pr_1", amountCents: 100_00 }]);
    await expect(verifyPromiseWith(db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(false);
    expect(row.status).toBe("PARTIALLY_FULFILLED");
    expect(history).toHaveLength(0);
  });

  it("rolls the transition back when the history write fails inside the transaction", async () => {
    const { db, row, history } = fakeDb(open(), [], { failHistory: true });
    await expect(verifyPromiseWith(db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(false);
    expect(row.status).toBe("OPEN");
    expect(row.version).toBe(3);
    expect(history).toHaveLength(0);
  });

  it("counts only verified settlements as money found", async () => {
    const unverified = fakeDb(open({ status: "PARTIALLY_FULFILLED" }), [{ promiseId: "pr_1", amountCents: 100_00, verified: false }]);
    await expect(verifyPromiseWith(unverified.db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(true);
    expect(unverified.row.status).toBe("NOT_SEEN_YET");
    expect((unverified.aggregateWhere()?.Settlement as { verified?: unknown } | undefined)?.verified).toBe(true);
  });

  it("leaves a promise alone before its promised date, and in a settled status", async () => {
    const early = fakeDb(open({ promisedDate: "2026-12-05" }));
    await expect(verifyPromiseWith(early.db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(false);
    expect(early.history).toHaveLength(0);

    const settled = fakeDb(open({ status: "FULFILLED" }));
    await expect(verifyPromiseWith(settled.db, "pr_1", "st_test", "2026-12-03")).resolves.toBe(false);
    expect(settled.row.status).toBe("FULFILLED");
    expect(settled.history).toHaveLength(0);
  });
});

describe("lease heartbeat", () => {
  it("reports the lease lost when renewal finds no run", async () => {
    const db = {
      monitorRun: {
        findFirst: async () => null,
        updateMany: async () => ({ count: 0 }),
      },
    } as unknown as PrismaClient;
    const heartbeat = startLeaseHeartbeat("tok_1", db, 5);
    try {
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(heartbeat.lost).toBe(true);
      expect(heartbeat.reason).toMatch(/Lease renewal failed/);
    } finally {
      heartbeat.stop();
    }
  });
});
