import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { handleCallback, verifyCallback } from "@/lib/upi";
import { applyPaymentEvent } from "@/lib/store";
import { triggerMonitor } from "@/lib/monitor";

/**
 * The UPI provider's payment callbacks (AGENTS.md section 6): check the signature first (a bad one changes nothing),
 * record the event id once (a repeat is ignored), find the visitor's copy from the store id, update the order.
 * Handles payment.success, payment.failed, payment.declined and refund.success. Returns quickly.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const { status, body } = await handleCallback(
    { rawBody, headers: request.headers },
    {
      verify: verifyCallback,
      apply: async (event, payload) => {
        const { result, storeId } = await applyPaymentEvent(event, payload);
        if (result === "applied") {
          revalidatePath("/", "layout");
          if (event.kind === "PAYMENT_SUCCESS" && storeId) void triggerMonitor(storeId, event.eventId);
        }
        return result;
      },
    },
  );
  return NextResponse.json(body, { status });
}
