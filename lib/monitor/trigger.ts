import type { StoreId } from "@/types";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { todayForStore } from "@/lib/shared/clock";
import { claimLease, releaseLease, failRun, sweepStore } from "@/lib/monitor";

/**
 * lib/monitor/trigger: fire an event-triggered monitor sweep for one store.
 *
 * Claims an EVENT lease (deduped by eventId when given) and runs the promise
 * verification sweep. Safe to call from anywhere a store's state changes; never
 * throws. Returns the sweep summary, or null when it couldn't run (no database,
 * store missing, lease already held/done).
 */
export async function triggerMonitor(storeId: StoreId, eventId?: string | null): Promise<unknown> {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();
  let store: { demoRunId: string | null } | null = null;
  try {
    store = await db.store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
  } catch {
    return null;
  }
  if (!store) return null;
  const demoRunId = store.demoRunId ?? "";
  const id = eventId ?? `evt_${crypto.randomUUID()}`;
  let token: string | null = null;
  try {
    token = await claimLease(storeId, demoRunId, "EVENT", id, db);
  } catch {
    return null;
  }
  if (!token) return null;
  try {
    const today = await todayForStore(db, storeId);
    const summary = await sweepStore(storeId, today, db);
    await releaseLease(token, db);
    return summary;
  } catch (error) {
    await failRun(token, error, db).catch(() => undefined);
    return null;
  }
}
