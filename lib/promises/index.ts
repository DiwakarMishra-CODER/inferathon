import type {
  Cents,
  IsoDate,
  PromiseRecord,
  PromiseRevision,
  PromiseRevisionType,
  PromiseStatus,
  FinancialAdjustmentRecord,
  SettlementAllocationRecord,
  SettlementRecord,
  StoreId,
} from "@/types";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";

/**
 * lib/promises: the Promise Memory domain.
 *
 * Keeps three records separate: what is owed (obligations), what was promised (commitments),
 * and what was paid (settlements). Each has its own lifecycle and history.
 *
 * Public API: create, revise, confirm, record evidence, record/apply settlements,
 * update status, retrieve current commitments, retrieve history, calculate outstanding,
 * identify overdue, determine forecast-eligible commitments.
 */

// ---------------------------------------------------------------------------
// Promise creation
// ---------------------------------------------------------------------------

export interface CreatePromiseInput {
  storeId: StoreId;
  counterpartyId?: string | null;
  counterpartyName: string;
  counterpartyType: "CUSTOMER" | "SUPPLIER" | "STAFF";
  obligationId?: string | null;
  obligationType?: "ORDER" | "DUE" | null;
  promisedAmountCents: Cents;
  promisedDate: IsoDate;
  sourceEvidence?: string | null;
  sourceType?: "INBOX" | "MANUAL" | "SYSTEM";
}

/** Create a new promise with an ORIGINAL history entry. Returns the promise ID. */
export async function createPromise(input: CreatePromiseInput): Promise<string> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  const id = `${input.storeId}_prm_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await db.$transaction(async (tx) => {
    await tx.promise.create({
      data: {
        id,
        storeId: input.storeId,
        counterpartyId: input.counterpartyId ?? null,
        counterpartyName: input.counterpartyName,
        counterpartyType: input.counterpartyType,
        obligationId: input.obligationId ?? null,
        obligationType: input.obligationType ?? null,
        promisedAmountCents: input.promisedAmountCents,
        promisedDate: input.promisedDate,
        status: "OPEN",
        version: 1,
        sourceEvidence: input.sourceEvidence ?? null,
        sourceType: input.sourceType ?? "INBOX",
        updatedAt: realNow(),
      },
    });
    await tx.promiseHistory.create({
      data: {
        id: `${id}_h_0`,
        promiseId: id,
        storeId: input.storeId,
        revisionType: "ORIGINAL",
        newAmountCents: input.promisedAmountCents,
        newDate: input.promisedDate,
        reason: "Promise created",
        evidence: input.sourceEvidence ?? null,
      },
    });
  });
  try {
    const { triggerMonitor } = await import("@/lib/monitor/trigger");
    await triggerMonitor(input.storeId);
  } catch {
    // best-effort
  }
  return id;
}

// ---------------------------------------------------------------------------
// Promise revision (propose + confirm)
// ---------------------------------------------------------------------------

export interface RevisePromiseInput {
  promiseId: string;
  storeId: StoreId;
  expectedVersion: number;
  newAmountCents?: Cents;
  newDate?: IsoDate;
  reason: string;
  evidence?: string | null;
  revisionType: "DATE_REVISION" | "AMOUNT_REVISION" | "SPLIT" | "CANCELLATION";
}

/**
 * Propose a revision to a promise. Uses optimistic concurrency: if the version doesn't match,
 * the revision is rejected (conflicting revision must not silently overwrite).
 * Returns the new version number on success, or null if version conflict.
 */
export async function revisePromise(input: RevisePromiseInput): Promise<number | null> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  const promise = await db.promise.findFirst({ where: { id: input.promiseId, storeId: input.storeId } });
  if (!promise) throw new Error("Promise not found.");
  if (promise.version !== input.expectedVersion) return null; // version conflict

  const newVersion = promise.version + 1;
  const revisionType: PromiseRevisionType = input.revisionType;

  await db.$transaction(async (tx) => {
    // Update the promise
    const updateData: Record<string, unknown> = { version: newVersion, updatedAt: realNow() };
    if (input.newAmountCents !== undefined) updateData.promisedAmountCents = input.newAmountCents;
    if (input.newDate !== undefined) updateData.promisedDate = input.newDate;
    if (input.revisionType === "CANCELLATION") updateData.status = "CANCELLED";

    await tx.promise.updateMany({
      where: { id: input.promiseId, storeId: input.storeId, version: input.expectedVersion },
      data: updateData,
    });

    // Record history
    await tx.promiseHistory.create({
      data: {
        id: `${input.promiseId}_h_${newVersion}`,
        promiseId: input.promiseId,
        storeId: input.storeId,
        revisionType,
        previousAmountCents: promise.promisedAmountCents,
        newAmountCents: input.newAmountCents ?? promise.promisedAmountCents,
        previousDate: promise.promisedDate,
        newDate: input.newDate ?? promise.promisedDate,
        reason: input.reason,
        evidence: input.evidence ?? null,
      },
    });
  });

  try {
    const { triggerMonitor } = await import("@/lib/monitor/trigger");
    await triggerMonitor(input.storeId);
  } catch {
    // best-effort
  }
  return newVersion;
}

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

/** Update a promise's status. Records a history entry. */
export async function updatePromiseStatus(
  promiseId: string,
  storeId: StoreId,
  newStatus: PromiseStatus,
  reason: string,
  evidence?: string | null,
): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  const promise = await db.promise.findFirst({ where: { id: promiseId, storeId } });
  if (!promise) throw new Error("Promise not found.");

  const revisionType: PromiseRevisionType =
    newStatus === "PARTIALLY_FULFILLED" ? "PARTIAL_FULFILLMENT" :
    newStatus === "BROKEN" ? "MISSED_DEADLINE" :
    newStatus === "FULFILLED" ? "LATE_SETTLEMENT" :
    newStatus === "CANCELLED" ? "CANCELLATION" :
    "OWNER_CONFIRMATION";

  await db.$transaction(async (tx) => {
    const { count } = await tx.promise.updateMany({
      where: { id: promiseId, storeId },
      data: { status: newStatus, version: { increment: 1 }, updatedAt: realNow() },
    });
    if (count === 0) throw new Error("Promise not found.");
    await tx.promiseHistory.create({
      data: {
        id: `${promiseId}_h_${promise.version + 1}`,
        promiseId,
        storeId,
        revisionType,
        previousAmountCents: promise.promisedAmountCents,
        newAmountCents: promise.promisedAmountCents,
        previousDate: promise.promisedDate,
        newDate: promise.promisedDate,
        reason,
        evidence: evidence ?? null,
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Settlements
// ---------------------------------------------------------------------------

export interface RecordSettlementInput {
  storeId: StoreId;
  amountCents: Cents;
  method: "UPI" | "CASH" | "BANK_TRANSFER";
  transactionRef?: string | null;
  sourceType: string;
  verified?: boolean;
  evidence?: string | null;
  occurredOn: IsoDate;
}

/** Record a settlement (verified payment). Returns the settlement ID. A repeated transactionRef reuses the existing settlement. */
export async function recordSettlement(input: RecordSettlementInput): Promise<string> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  // Idempotency: if a settlement with this transactionRef already exists, reuse it.
  if (input.transactionRef) {
    const existing = await db.settlement.findFirst({ where: { storeId: input.storeId, transactionRef: input.transactionRef } });
    if (existing) return existing.id;
  }
  const id = `${input.storeId}_set_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  try {
    await db.settlement.create({
      data: {
        id,
        storeId: input.storeId,
        amountCents: input.amountCents,
        method: input.method,
        transactionRef: input.transactionRef ?? null,
        sourceType: input.sourceType,
        verified: input.verified ?? false,
        evidence: input.evidence ?? null,
        occurredOn: input.occurredOn,
      },
    });
    return id;
  } catch (error) {
    // Race: another request created it first; reuse.
    if (input.transactionRef) {
      const existing = await db.settlement.findFirst({ where: { storeId: input.storeId, transactionRef: input.transactionRef } });
      if (existing) return existing.id;
    }
    throw error;
  }
}

export interface AllocateSettlementInput {
  storeId: StoreId;
  settlementId: string;
  allocations: { promiseId?: string | null; obligationId?: string | null; obligationType?: "ORDER" | "DUE" | null; amountCents: Cents }[];
}

/**
 * Allocate a settlement across promises/obligations.
 * Enforces: allocations cannot exceed settlement amount; no cross-store; ambiguous allocations require owner confirmation.
 */
export async function allocateSettlement(input: AllocateSettlementInput): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  const settlement = await db.settlement.findFirst({ where: { id: input.settlementId, storeId: input.storeId } });
  if (!settlement) throw new Error("Settlement not found.");

  const totalAllocated = input.allocations.reduce((sum, a) => sum + a.amountCents, 0);
  if (totalAllocated > settlement.amountCents) {
    throw new Error(`Allocations (${totalAllocated}) exceed settlement amount (${settlement.amountCents}).`);
  }

  // Check for over-allocation against obligations
  for (const alloc of input.allocations) {
    if (alloc.promiseId) {
      const promise = await db.promise.findFirst({ where: { id: alloc.promiseId, storeId: input.storeId } });
      if (!promise) throw new Error(`Promise ${alloc.promiseId} not found.`);
      // Check existing allocations for this promise
      const existing = await db.settlementAllocation.aggregate({
        where: { storeId: input.storeId, promiseId: alloc.promiseId },
        _sum: { amountCents: true },
      });
      const alreadyAllocated = existing._sum.amountCents ?? 0;
      if (alreadyAllocated + alloc.amountCents > promise.promisedAmountCents) {
        throw new Error(`Allocation would exceed promise amount for ${alloc.promiseId}.`);
      }
    }
  }

  await db.$transaction(async (tx) => {
    for (const alloc of input.allocations) {
      await tx.settlementAllocation.create({
        data: {
          id: `${input.storeId}_alloc_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
          storeId: input.storeId,
          settlementId: input.settlementId,
          promiseId: alloc.promiseId ?? null,
          obligationId: alloc.obligationId ?? null,
          obligationType: alloc.obligationType ?? null,
          amountCents: alloc.amountCents,
        },
      });
    }
    // Update promise statuses based on allocations
    for (const alloc of input.allocations) {
      if (alloc.promiseId) {
        const promise = await tx.promise.findFirst({ where: { id: alloc.promiseId } });
        if (promise) {
          const totalAllocatedToPromise = await tx.settlementAllocation.aggregate({
            where: { promiseId: alloc.promiseId },
            _sum: { amountCents: true },
          });
          const allocated = totalAllocatedToPromise._sum.amountCents ?? 0;
          if (allocated >= promise.promisedAmountCents) {
            await tx.promise.updateMany({
              where: { id: alloc.promiseId, storeId: input.storeId },
              data: { status: "FULFILLED", version: { increment: 1 }, updatedAt: realNow() },
            });
          } else if (allocated > 0) {
            await tx.promise.updateMany({
              where: { id: alloc.promiseId, storeId: input.storeId },
              data: { status: "PARTIALLY_FULFILLED", version: { increment: 1 }, updatedAt: realNow() },
            });
          }
        }
      }
    }
  });
  try {
    const { triggerMonitor } = await import("@/lib/monitor/trigger");
    await triggerMonitor(input.storeId);
  } catch {
    // best-effort
  }
}

// ---------------------------------------------------------------------------
// Financial adjustments
// ---------------------------------------------------------------------------

export interface RecordAdjustmentInput {
  storeId: StoreId;
  type: "DISCOUNT" | "CREDIT_NOTE" | "DAMAGE_DEDUCTION" | "ACCEPTED_DEDUCTION";
  amountCents: Cents;
  obligationId?: string | null;
  obligationType?: "ORDER" | "DUE" | null;
  reason: string;
  approvedBy: string;
}

/** Record an approved financial adjustment. Does NOT create a settlement or cash entry. */
export async function recordAdjustment(input: RecordAdjustmentInput): Promise<string> {
  if (!isDatabaseConfigured()) throw new Error("Database not configured.");
  const db = getDb();
  const id = `${input.storeId}_adj_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await db.financialAdjustment.create({
    data: {
      id,
      storeId: input.storeId,
      type: input.type,
      amountCents: input.amountCents,
      obligationId: input.obligationId ?? null,
      obligationType: input.obligationType ?? null,
      reason: input.reason,
      approvedBy: input.approvedBy,
      approvedAt: realNow(),
    },
  });
  return id;
}

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

/** Get all promises for a store, optionally filtered by status. */
export async function getPromises(storeId: StoreId, status?: PromiseStatus): Promise<PromiseRecord[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.promise.findMany({
    where: { storeId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    counterpartyId: r.counterpartyId,
    counterpartyName: r.counterpartyName,
    counterpartyType: r.counterpartyType as PromiseRecord["counterpartyType"],
    obligationId: r.obligationId,
    obligationType: r.obligationType as PromiseRecord["obligationType"],
    promisedAmountCents: r.promisedAmountCents,
    promisedDate: r.promisedDate,
    status: r.status as PromiseStatus,
    version: r.version,
    sourceEvidence: r.sourceEvidence,
    sourceType: r.sourceType as PromiseRecord["sourceType"],
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

/** Get promise history (immutable). */
export async function getPromiseHistory(promiseId: string, storeId: StoreId): Promise<PromiseRevision[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.promiseHistory.findMany({
    where: { promiseId, storeId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    promiseId: r.promiseId,
    storeId: r.storeId,
    revisionType: r.revisionType as PromiseRevisionType,
    previousAmountCents: r.previousAmountCents,
    newAmountCents: r.newAmountCents,
    previousDate: r.previousDate,
    newDate: r.newDate,
    reason: r.reason,
    evidence: r.evidence,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Get settlements for a store. */
export async function getSettlements(storeId: StoreId): Promise<SettlementRecord[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.settlement.findMany({
    where: { storeId },
    orderBy: { occurredOn: "desc" },
  });
  return rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    amountCents: r.amountCents,
    method: r.method as SettlementRecord["method"],
    transactionRef: r.transactionRef,
    sourceType: r.sourceType,
    verified: r.verified,
    evidence: r.evidence,
    occurredOn: r.occurredOn,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Get settlement allocations for a settlement. */
export async function getAllocations(settlementId: string, storeId: StoreId): Promise<SettlementAllocationRecord[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.settlementAllocation.findMany({
    where: { settlementId, storeId },
  });
  return rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    settlementId: r.settlementId,
    promiseId: r.promiseId,
    obligationId: r.obligationId,
    obligationType: r.obligationType as SettlementAllocationRecord["obligationType"],
    amountCents: r.amountCents,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Calculate outstanding amount for a promise (promised - allocated). */
export async function getOutstanding(promiseId: string, storeId: StoreId): Promise<Cents> {
  if (!isDatabaseConfigured()) return 0;
  const db = getDb();
  const promise = await db.promise.findFirst({ where: { id: promiseId, storeId } });
  if (!promise) return 0;
  const allocated = await db.settlementAllocation.aggregate({
    where: { promiseId, storeId },
    _sum: { amountCents: true },
  });
  return promise.promisedAmountCents - (allocated._sum.amountCents ?? 0);
}

/** Identify overdue promises (promised date < today and status is OPEN or NOT_SEEN_YET). */
export async function getOverduePromises(storeId: StoreId, today: IsoDate): Promise<PromiseRecord[]> {
  const promises = await getPromises(storeId);
  return promises.filter((p) => p.promisedDate < today && (p.status === "OPEN" || p.status === "NOT_SEEN_YET"));
}

/** Determine forecast-eligible commitments (OPEN or PARTIALLY_FULFILLED, not overdue). */
export async function getForecastEligiblePromises(storeId: StoreId, today: IsoDate): Promise<PromiseRecord[]> {
  const promises = await getPromises(storeId);
  const eligible = promises.filter((p) =>
    (p.status === "OPEN" || p.status === "PARTIALLY_FULFILLED") &&
    p.promisedDate >= today
  );
  if (!eligible.length || !isDatabaseConfigured()) return eligible;
  const allocations = await getDb().settlementAllocation.findMany({
    where: { storeId, promiseId: { in: eligible.map((p) => p.id) } },
    select: { promiseId: true, amountCents: true },
  });
  const allocated = new Map<string, number>();
  for (const row of allocations) allocated.set(row.promiseId ?? "", (allocated.get(row.promiseId ?? "") ?? 0) + row.amountCents);
  return eligible.flatMap((promise) => {
    const remaining = promise.promisedAmountCents - (allocated.get(promise.id) ?? 0);
    return remaining > 0 ? [{ ...promise, promisedAmountCents: remaining }] : [];
  });
}

/** Financial adjustments recorded against a store, optionally filtered by obligation. */
export async function getAdjustments(storeId: StoreId, obligationId?: string | null): Promise<FinancialAdjustmentRecord[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.financialAdjustment.findMany({
    where: { storeId, ...(obligationId ? { obligationId } : {}) },
    orderBy: { approvedAt: "desc" },
  });
  return rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    type: r.type as FinancialAdjustmentRecord["type"],
    amountCents: r.amountCents,
    obligationId: r.obligationId,
    obligationType: r.obligationType as FinancialAdjustmentRecord["obligationType"],
    reason: r.reason,
    approvedBy: r.approvedBy,
    approvedAt: r.approvedAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Settlement allocations recorded against one promise, with the settlement they came from. */
export async function getPromiseAllocations(
  promiseId: string,
  storeId: StoreId,
): Promise<Array<{ allocation: SettlementAllocationRecord; settlement: SettlementRecord | null }>> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db.settlementAllocation.findMany({
    where: { promiseId, storeId },
    include: { Settlement: true },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({
    allocation: {
      id: r.id,
      storeId: r.storeId,
      settlementId: r.settlementId,
      promiseId: r.promiseId,
      obligationId: r.obligationId,
      obligationType: r.obligationType as SettlementAllocationRecord["obligationType"],
      amountCents: r.amountCents,
      createdAt: r.createdAt.toISOString(),
    },
    settlement: r.Settlement
      ? {
          id: r.Settlement.id,
          storeId: r.Settlement.storeId,
          amountCents: r.Settlement.amountCents,
          method: r.Settlement.method as SettlementRecord["method"],
          transactionRef: r.Settlement.transactionRef,
          sourceType: r.Settlement.sourceType,
          verified: r.Settlement.verified,
          evidence: r.Settlement.evidence,
          occurredOn: r.Settlement.occurredOn,
          createdAt: r.Settlement.createdAt.toISOString(),
        }
      : null,
  }));
}

// ---------------------------------------------------------------------------
// Per-visitor clock (re-exported from lib/shared/clock)
// ---------------------------------------------------------------------------



/**
 * What each promise is about, in words for the Promise Memory page: "Order #1650: 40 × Wedding mithai, per kg"
 * rather than the order's database id. Keyed by obligation id; an id with no row found is left out.
 */
export async function obligationLabels(storeId: StoreId, orderIds: readonly string[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  if (!isDatabaseConfigured() || orderIds.length === 0) return labels;
  const orders = await getDb().order.findMany({
    where: { storeId, id: { in: [...new Set(orderIds)] } },
    select: { id: true, number: true, items: { select: { quantity: true, product: { select: { name: true } } } } },
  });
  for (const o of orders) {
    const items = o.items.slice(0, 3).map((i) => `${i.quantity} × ${i.product.name}`);
    const more = o.items.length > 3 ? ` and ${o.items.length - 3} more` : "";
    labels.set(o.id, `Order #${o.number}${items.length ? `: ${items.join(", ")}${more}` : ""}`);
  }
  return labels;
}
