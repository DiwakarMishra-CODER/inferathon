"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { forgetAgents, runAgents } from "../agents";
import { getVisitorStoreId, resetStore } from "@/lib/demo";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";

export type ResetResult = { status: "idle" } | { status: "done"; runId: string } | { status: "failed"; message: string };

/** Puts this visitor's copy of Chashni Sweets back at the start of the story. Other visitors are untouched. */
export async function resetMyCopy(previous: ResetResult): Promise<ResetResult> {
  void previous;
  if (!isDatabaseConfigured()) {
    return { status: "failed", message: "Saving is off in this version of the demo, so there's nothing to reset: the pages show sample data." };
  }
  const storeId = await getVisitorStoreId();
  try {
    const store = await getDb().store.findUnique({
      where: { id: storeId },
      select: { isDemo: true },
    });
    if (store && !store.isDemo) {
      return {
        status: "failed",
        message: "Real merchant production accounts cannot be overwritten by demo resets.",
      };
    }

    const runId = await resetStore(storeId);
    forgetAgents(storeId);
    after(() => runAgents(storeId));
    revalidatePath("/", "layout");
    return { status: "done", runId };
  } catch (error) {
    console.error(`[demo] reset failed for ${storeId}:`, error instanceof Error ? error.message : error);
    return { status: "failed", message: "The reset didn't finish, and nothing was half-changed: it runs all at once or not at all. Try again in a minute." };
  }
}

export type AdvanceResult = { status: "idle" } | { status: "done"; day: string } | { status: "failed"; message: string };

/** Moves this visitor's demo clock forward one day (the "Next day" button). */
export async function advanceDay(previous: AdvanceResult): Promise<AdvanceResult> {
  void previous;
  if (!isDatabaseConfigured()) {
    return { status: "failed", message: "Saving is off, so the demo clock can't move." };
  }
  const storeId = await getVisitorStoreId();
  try {
    const store = await getDb().store.findUnique({ where: { id: storeId }, select: { isDemo: true } });
    if (store && !store.isDemo) {
      return { status: "failed", message: "Real merchant accounts can't use the demo clock." };
    }
    const { advanceStoreDate } = await import("@/lib/demo");
    const next = await advanceStoreDate(storeId);
    revalidatePath("/", "layout");
    return { status: "done", day: next };
  } catch (error) {
    console.error(`[demo] advance failed for ${storeId}:`, error instanceof Error ? error.message : error);
    return { status: "failed", message: "The day didn't move. Try again in a minute." };
  }
}
