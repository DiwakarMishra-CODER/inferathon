import type { RecoveryActionStatus, StoreId } from "@/types";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";

export interface NewRecoveryAction {
  kind: string;
  payeeId?: string | null;
  orderId?: string | null;
  dueId?: string | null;
  targetKind?: string | null;
  targetId?: string | null;
  amountCents?: number;
  message?: string | null;
  maxAttempts?: number;
  expiresInDays?: number;
  demoRunId?: string | null;
}

export async function createRecoveryAction(storeId: StoreId, input: NewRecoveryAction): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();
  const id = `${storeId}_ra_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const expiresAt = input.expiresInDays ? new Date(realNow().getTime() + input.expiresInDays * 24 * 60 * 60 * 1000) : null;
  await db.recoveryAction.create({
    data: {
      id,
      storeId,
      demoRunId: input.demoRunId ?? null,
      kind: input.kind,
      status: "PROPOSED",
      targetKind: input.targetKind ?? null,
      targetId: input.targetId ?? null,
      payeeId: input.payeeId ?? null,
      orderId: input.orderId ?? null,
      dueId: input.dueId ?? null,
      amountCents: input.amountCents ?? 0,
      message: input.message ?? null,
      maxAttempts: input.maxAttempts ?? 3,
      expiresAt,
    },
  });
  return id;
}

export async function setRecoveryActionStatus(storeId: StoreId, id: string, status: RecoveryActionStatus, detail?: string): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  const db = getDb();
  const data: Record<string, unknown> = { status };
  if (detail !== undefined) data.supplierResponse = detail;
  if (status === "ACCEPTED" || status === "REFUSED" || status === "EXPIRED" || status === "DONE") data.respondedAt = realNow();
  const res = await db.recoveryAction.updateMany({ where: { id, storeId }, data });
  return res.count > 0;
}

export async function listRecoveryActions(storeId: StoreId, status?: RecoveryActionStatus): Promise<unknown[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  return db.recoveryAction.findMany({ where: { storeId, ...(status ? { status } : {}) }, orderBy: { createdAt: "desc" } });
}

export async function expireStaleRecoveryActions(storeId: StoreId): Promise<number> {
  if (!isDatabaseConfigured()) return 0;
  const db = getDb();
  const now = realNow();
  const res = await db.recoveryAction.updateMany({
    where: { storeId, status: { in: ["PROPOSED", "APPROVED", "WAITING"] }, expiresAt: { lt: now } },
    data: { status: "EXPIRED", respondedAt: now },
  });
  return res.count;
}

export function canRetryAction(attempts: number, maxAttempts: number): boolean {
  return attempts < maxAttempts;
}

export const createRecoveryActionRecord = createRecoveryAction;
export const updateRecoveryActionStatus = setRecoveryActionStatus;