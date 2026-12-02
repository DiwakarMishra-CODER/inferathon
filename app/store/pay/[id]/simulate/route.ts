import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { handleCallback, simulatePaymentCallback, verifyCallback } from "@/lib/upi";
import { applyPaymentEvent, findAttempt } from "@/lib/store";
import { realNow } from "@/lib/shared/clock";

const OUTCOME = z.enum(["SUCCESS", "FAILED", "DECLINED"]);

/**
 * The customer pressed a button in the (simulated) UPI app. The simulated provider sends its signed callback, and it
 * goes through exactly the same check and recording as one arriving at /api/upi/callback: signature first, each event
 * recorded once. A double click within a few seconds is the same event, so it's recorded once.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requestId = decodeURIComponent(id);
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);
  const outcome = OUTCOME.safeParse((await request.formData()).get("outcome"));
  const attempt = await findAttempt(requestId).catch(() => null);
  if (!outcome.success || !attempt) return to("/store?error=1");

  const callback = simulatePaymentCallback({
    storeId: attempt.storeId,
    upiRequestId: requestId,
    amountCents: attempt.amountCents,
    outcome: outcome.data,
    attempt: Math.floor(realNow().getTime() / 5_000),
  });
  const { status } = await handleCallback(callback, {
    verify: verifyCallback,
    apply: async (event, payload) => (await applyPaymentEvent(event, payload)).result,
  });
  if (status !== 200) return to("/store?error=1");
  revalidatePath("/", "layout");
  return outcome.data === "SUCCESS" ? to(`/store/paid?order=${encodeURIComponent(attempt.orderId)}`) : to(`/store/pay/${encodeURIComponent(requestId)}`);
}
