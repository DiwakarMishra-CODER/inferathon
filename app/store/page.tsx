import type { Metadata } from "next";
import Link from "next/link";
import { getVisitorStoreId } from "@/lib/demo";
import { getStoreSettings, listProducts } from "@/lib/store";
import { formatRupees } from "@/lib/shared/money";

export const metadata: Metadata = { title: "Chashni Sweets: order online" };

const NOTICE: Record<string, string> = {
  failed: "That UPI payment didn't go through, so nothing was taken. You can try again.",
  declined: "You declined the payment in your UPI app, so nothing was taken.",
  error: "That order didn't go through, and nothing was taken. Try again in a minute.",
};

/** The customer's side: the shop's own order page, paid by UPI (simulated: no real money moves). */
export default async function StorePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const notice = Object.keys(NOTICE).find((k) => params[k] !== undefined);
  const storeId = await getVisitorStoreId();
  const [products, settings] = await Promise.all([listProducts(storeId).catch(() => []), getStoreSettings(storeId).catch(() => null)]);
  const shop = settings?.name ?? "Chashni Sweets";

  return (
    <div className="min-h-dvh bg-paper">
      <div className="bg-brand px-5 py-2 text-[13px] leading-5 text-white lg:px-12">
        <p className="mx-auto flex max-w-[1160px] flex-wrap justify-between gap-x-4">
          <span>Simulated shop: payments use a simulated UPI app, so no real money moves.</span>
          <Link href="/demo" className="font-medium underline decoration-white/40 underline-offset-4 hover:decoration-white">
            Back to tmrw
          </Link>
        </p>
      </div>

      <header className="mx-auto max-w-[1160px] px-5 pt-10 lg:px-12 lg:pt-16">
        <h1 className="font-serif text-[3rem] leading-none text-ink lg:text-[4rem]">{shop}</h1>
        <p className="mt-3 max-w-[46ch] text-[17px] leading-7 text-ink-muted">
          Mithai and namkeen from Jaipur, made fresh in our own bhatti every morning. Order ahead and pay by UPI.
        </p>
      </header>

      <main className="mx-auto max-w-[1160px] space-y-8 px-5 pt-10 pb-20 lg:px-12">
        {notice ? (
          <p role="status" className="flex max-w-[60ch] items-start gap-2 rounded-tile bg-surface p-4 text-[15px] leading-6 text-ink">
            <span aria-hidden className="mt-2 inline-block size-2 shrink-0 rounded-full bg-ink-muted" />
            {NOTICE[notice]}
          </p>
        ) : null}

        {products.length === 0 ? (
          <p className="text-[16px] text-ink-muted">The shop is being set up. Reload in a moment.</p>
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {products.map((p) => (
              <li key={p.id} className="flex flex-col rounded-card bg-surface p-5">
                <div aria-hidden className="flex aspect-[5/2] items-end rounded-tile bg-paper p-4 sm:aspect-[4/3]">
                  <span className="font-serif text-[1.75rem] leading-[1.05] text-ink">{p.name.replace(/, (?:per kg|\d+ ?k?g)$/, "")}</span>
                </div>
                <h2 className="mt-4 text-[16px] leading-6 font-semibold text-ink">{p.name}</h2>
                <p className="mt-1 flex-1 text-[14px] leading-[1.45] text-ink-muted">{p.description}</p>
                <form action="/store/checkout" method="post" className="mt-4 flex items-center justify-between gap-3">
                  <span className="font-serif text-[1.75rem] leading-none text-ink">{formatRupees(p.priceCents)}</span>
                  <input type="hidden" name="sku" value={p.sku} />
                  <button type="submit" className="min-h-11 rounded-control bg-ink px-4 text-[15px] font-medium text-white hover:bg-brand">
                    Pay by UPI
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[14px] text-ink-muted">Prices in rupees, taxes included. One item per order.</p>
      </main>
    </div>
  );
}
