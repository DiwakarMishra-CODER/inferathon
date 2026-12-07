"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getVisitorStoreId } from "@/lib/demo";
import { allocateSettlement, getOutstanding, getPromises, recordSettlement, updatePromiseStatus } from "@/lib/promises";
import { todayForStore } from "@/lib/shared/clock";
import { rupeesToCents } from "@/lib/shared/money";

/**
 * Owner-confirmed promise outcomes (Promise Memory):
 * - cash received that the UPI records cannot show, recorded as a verified
 *   CASH settlement and allocated to the promise (capped at what is outstanding);
 * - a "not seen yet" promise the owner confirms was not paid becomes BROKEN.
 * Neither moves money: both only record facts the owner states.
 */

function fail(message: string): never {
  redirect(`/promises?error=${encodeURIComponent(message)}`);
}

export async function recordCashPromise(formData: FormData): Promise<void> {
  const storeId = await getVisitorStoreId();
  const promiseId = formData.get("promiseId")?.toString() ?? "";
  let amount: number;
  try {
    amount = rupeesToCents(formData.get("amountRupees")?.toString() ?? "");
  } catch {
    fail("Enter the cash amount in whole rupees.");
  }
  const promises = await getPromises(storeId).catch(() => []);
  const promise = promises.find((p) => p.id === promiseId);
  if (!promise) fail("That promise is not on this shop's list.");
  if (!Number.isSafeInteger(amount) || amount <= 0) fail("Enter the cash amount in whole rupees.");
  const outstanding = await getOutstanding(promiseId, storeId).catch(() => 0);
  if (amount > outstanding) fail("That is more than this promise still owes. Record only what was actually received.");

  const settlementId = await recordSettlement({
    storeId,
    amountCents: amount,
    method: "CASH",
    sourceType: "OWNER_CONFIRMED_CASH",
    verified: true,
    evidence: "Owner confirmed cash received (Promise Memory)",
    occurredOn: await todayForStore(storeId),
  });
  await allocateSettlement({ storeId, settlementId, allocations: [{ promiseId, amountCents: amount }] });

  revalidatePath("/promises");
  redirect("/promises?recorded=1");
}

export async function markPromiseBroken(formData: FormData): Promise<void> {
  const storeId = await getVisitorStoreId();
  const promiseId = formData.get("promiseId")?.toString() ?? "";
  const promises = await getPromises(storeId).catch(() => []);
  const promise = promises.find((p) => p.id === promiseId);
  if (!promise) fail("That promise is not on this shop's list.");
  if (promise.status !== "NOT_SEEN_YET") fail("Only a promise still marked not yet seen can be confirmed not paid.");

  await updatePromiseStatus(promiseId, storeId, "BROKEN", "Owner confirmed not paid");
  revalidatePath("/promises");
  redirect("/promises?recorded=1");
}
