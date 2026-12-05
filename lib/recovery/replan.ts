import type { StoreId } from "@/types";
import { planRecovery } from "./planner";
import { isDatabaseConfigured } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";

/**
 * lib/recovery/replan: auto-replanning when the shop's state changes.
 *
 * Re-running the recovery planner on every tiny change would loop and burn SIE/DB credits, so this module dedupes
 * concurrent calls, skips a replan when the plan hasn't changed, and never lets the planner call itself.
 */

interface ReplanState {
  running: Promise<ReplanResult> | null;
  lastHash: string | null;
  lastAt: number;
  /** Guard against the planner triggering another replan while one is in flight. */
  depth: number;
}

const states = new Map<string, ReplanState>();
const MIN_INTERVAL_MS = 1_000;
const MAX_DEPTH = 1;

export interface ReplanResult {
  storeId: StoreId;
  trigger: string;
  changed: boolean;
  skipped: boolean;
  skipReason: string | null;
  plan: Awaited<ReturnType<typeof planRecovery>> | null;
}

function stateFor(storeId: string): ReplanState {
  let s = states.get(storeId);
  if (!s) {
    s = { running: null, lastHash: null, lastAt: 0, depth: 0 };
    states.set(storeId, s);
  }
  return s;
}

function hashPlan(plan: Awaited<ReturnType<typeof planRecovery>>): string {
  return JSON.stringify({
    base: plan.baseFirstShortfall,
    options: plan.options.map((o) => ({ id: o.id, score: o.score, safe: o.safe, shortAfter: o.shortDaysAfter, minAfter: o.minimumClosingAfterCents })),
    noSafe: plan.noSafeSolution,
  });
}

export async function replan(storeId: StoreId, trigger = "manual"): Promise<ReplanResult> {
  const s = stateFor(storeId);
  if (s.running) return s.running;
  if (s.depth >= MAX_DEPTH) {
    return { storeId, trigger, changed: false, skipped: true, skipReason: "A replan is already running for this store.", plan: null };
  }
  const now = realNow().getTime();
  if (now - s.lastAt < MIN_INTERVAL_MS) {
    return { storeId, trigger, changed: false, skipped: true, skipReason: "Replanned just now; waiting before trying again.", plan: null };
  }

  s.depth += 1;
  const run = (async (): Promise<ReplanResult> => {
    if (!isDatabaseConfigured()) {
      return { storeId, trigger, changed: false, skipped: true, skipReason: "No database connected.", plan: null };
    }
    try {
      const plan = await planRecovery(storeId);
      const hash = hashPlan(plan);
      const changed = hash !== s.lastHash;
      s.lastHash = hash;
      s.lastAt = realNow().getTime();
      // Only propose new reminders when the plan actually changed: prevents reminder loops.
      if (changed) {
        try {
          const { runRecoveryAgent } = await import("./index");
          await runRecoveryAgent(storeId);
        } catch {
          // agent failure is not app failure
        }
      }
      return { storeId, trigger, changed, skipped: false, skipReason: null, plan };
    } catch (error) {
      return { storeId, trigger, changed: false, skipped: true, skipReason: error instanceof Error ? error.message : "Replan failed.", plan: null };
    } finally {
      s.depth = Math.max(0, s.depth - 1);
      s.running = null;
    }
  })();
  s.running = run;
  return run;
}

export const autoReplan = replan;
export const triggerReplan = replan;
export const replanStore = replan;

export function forgetReplan(storeId: StoreId): void {
  states.delete(storeId);
}

export function replanStateForTests(storeId: StoreId): ReplanState {
  return stateFor(storeId);
}