import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { createPaymentRequest } from "@/lib/upi";
import { getStoreSettings, recordAttempt, startStoreCheckout } from "@/lib/store";

/**
 * "Pay by UPI": the customer creates their own order (the store routes are among the few allowed to use the UPI
 * gateway, AGENTS.md section 6). A new order, a UPI payment request carrying the visitor's storeId, then the pay page.
 */
export async function POST(request: NextRequest) {
  const back = (reason: string) => NextResponse.redirect(new URL(`/store?${reason}=1`, request.url), 303);
  const sku = z.string().min(1).max(40).safeParse((await request.formData()).get("sku"));
  if (!sku.success) return back("error");
  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    const [order, settings] = await Promise.all([startStoreCheckout(storeId, sku.data), getStoreSettings(storeId)]);
    const payment = await createPaymentRequest({
      storeId,
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      amountCents: order.amountCents,
      shopName: settings.name,
      idempotencyKey: order.idempotencyKey,
    });
    await recordAttempt({ storeId, orderId: order.orderId, upiRequestId: payment.id, amountCents: order.amountCents, source: "STORE" });
    return NextResponse.redirect(new URL(`/store/pay/${encodeURIComponent(payment.id)}`, request.url), 303);
  } catch (error) {
    console.error("[store] checkout failed:", error instanceof Error ? error.message : error);
    return back("error");
  }
}
