import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { shopUpiId, upiIntentUri } from "@/lib/upi";
import { findAttempt, getStoreSettings } from "@/lib/store";
import { formatCents } from "@/lib/shared/money";

export const metadata: Metadata = { title: "Pay by UPI" };

/**
 * The payment link a customer opens (from the shop page, or from a reminder). It stands in for the customer's UPI
 * app: the amount is fixed, and the buttons send the same signed callback a real UPI provider would. Simulated, and
 * it says so.
 */
export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const attempt = await findAttempt(decodeURIComponent(id)).catch(() => null);
  if (!attempt) notFound();
  const settings = await getStoreSettings(attempt.storeId).catch(() => null);
  const shop = settings?.name ?? "Chashni Sweets";
  const open = attempt.status === "CREATED" || attempt.status === "FAILED" || attempt.status === "DECLINED";
  const intent = upiIntentUri({ shopName: shop, amountCents: attempt.amountCents, orderNumber: attempt.orderNumber, requestId: attempt.upiRequestId });

  return (
    <div className="min-h-dvh bg-surface px-5 py-12 lg:py-20">
      <main className="mx-auto max-w-[440px] space-y-5">
        <p className="rounded-tile border border-dashed border-ink/40 bg-paper px-4 py-3 text-[14px] leading-5 text-ink">
          <span className="font-semibold">Simulated UPI payment.</span> This page stands in for your UPI app, so the demo works without a bank. No money
          moves.
        </p>
        <div className="rounded-card bg-paper p-6 ring-1 ring-ink/[0.08]">
          <p className="text-[15px] text-ink-muted">
            {shop}, order #{attempt.orderNumber}
          </p>
          <p className="mt-2 font-serif text-[2.75rem] leading-none text-ink tabular">{formatCents(attempt.amountCents)}</p>
          <dl className="mt-4 space-y-1 text-[14px] leading-5">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-muted">To</dt>
              <dd className="text-ink">{shopUpiId(shop)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-muted">Reference</dt>
              <dd className="break-all text-ink">{attempt.upiRequestId}</dd>
            </div>
          </dl>

          {open ? (
            <form action={`/store/pay/${encodeURIComponent(attempt.upiRequestId)}/simulate`} method="post" className="mt-6 flex flex-col gap-3">
              {attempt.status !== "CREATED" ? (
                <p role="status" className="text-[14px] leading-5 text-ink">
                  {attempt.status === "FAILED" ? "The last try didn't go through. Nothing was taken." : "The last try was declined. Nothing was taken."}
                </p>
              ) : null}
              <button
                type="submit"
                name="outcome"
                value="SUCCESS"
                className="inline-flex min-h-12 items-center justify-center rounded-control bg-brand px-4 text-[16px] font-semibold text-white hover:bg-ink"
              >
                Pay {formatCents(attempt.amountCents)}
              </button>
              <div className="flex flex-wrap justify-center gap-x-5 text-[14px]">
                <button type="submit" name="outcome" value="FAILED" className="min-h-11 text-ink underline decoration-ink/30 underline-offset-4">
                  Try a payment that fails
                </button>
                <button type="submit" name="outcome" value="DECLINED" className="min-h-11 text-ink underline decoration-ink/30 underline-offset-4">
                  Decline in the app
                </button>
              </div>
              <p className="text-[13px] leading-5 break-all text-ink-muted">
                On a phone, a real UPI app would open this link: <span className="text-ink">{intent}</span>
              </p>
            </form>
          ) : (
            <div className="mt-6 space-y-3">
              <p className="text-[17px] leading-7 text-ink">This order is already paid{attempt.utr ? ` (UTR ${attempt.utr})` : ""}.</p>
              <Link href={`/store/paid?order=${encodeURIComponent(attempt.orderId)}`} className="inline-flex text-[15px] text-ink underline decoration-ink/30 underline-offset-4">
                See the payment
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
