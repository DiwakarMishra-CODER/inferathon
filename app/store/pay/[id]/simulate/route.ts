import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { handleCallback, simulatePaymentCallback, verifyCallback } from "@/lib/upi";
import { applyPaymentEvent, findAttempt } from "@/lib/store";
import { realNow } from "@/lib/shared/clock";
import { triggerMonitor } from "@/lib/monitor";

const OUTCOME = z.enum(["SUCCESS", "PARTIAL", "FAILED", "DECLINED"]);

function parseRupees(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

/**
 * The customer pressed a button in the (simulated) UPI app. The simulated provider sends its signed callback, and it
 * goes through exactly the same check and recording as one arriving at /api/upi/callback: signature first, each event
 * recorded once. A double click within a few seconds is the same event, so it's recorded once.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requestId = decodeURIComponent(id);
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  const form = await request.formData();
  const outcome = OUTCOME.safeParse(form.get("outcome"));
  const attempt = await findAttempt(requestId).catch(() => null);
  if (!outcome.success || !attempt) return to("/store?error=1");
  if (attempt.status === "PAID" || attempt.status === "REFUNDED") {
    return to(`/store/paid?order=${encodeURIComponent(attempt.orderId)}`);
  }
  const amountCents = outcome.data === "PARTIAL" ? parseRupees(form.get("amountRupees")) : attempt.amountCents;
  if (amountCents === null || amountCents <= 0 || amountCents > attempt.amountCents || (outcome.data === "PARTIAL" && amountCents === attempt.amountCents)) {
    return to(`/store/pay/${encodeURIComponent(requestId)}?error=1`);
  }

  const callback = simulatePaymentCallback({
    storeId: attempt.storeId,
    upiRequestId: requestId,
    amountCents,
    outcome: outcome.data === "PARTIAL" ? "SUCCESS" : outcome.data,
    attempt: Math.floor(realNow().getTime() / 5_000),
  });
  let appliedStoreId: string | null = attempt.storeId;
  let wasApplied = false;
  const { status } = await handleCallback(callback, {
    verify: verifyCallback,
    apply: async (event, payload) => {
      const r = await applyPaymentEvent(event, payload);
      if (r.result === "applied") wasApplied = true;
      if (r.storeId) appliedStoreId = r.storeId;
      return r.result;
    },
  });
  if (status !== 200) return to("/store?error=1");
  revalidatePath("/", "layout");
  if (wasApplied && (outcome.data === "SUCCESS" || outcome.data === "PARTIAL") && appliedStoreId) void triggerMonitor(appliedStoreId);
  return outcome.data === "SUCCESS" || outcome.data === "PARTIAL"
    ? to(`/store/paid?order=${encodeURIComponent(attempt.orderId)}`)
    : to(`/store/pay/${encodeURIComponent(requestId)}`);
}
