# lib/demo/


**What goes here:** the SIMULATED Chashni Sweets sample shop (a mithai shop in Jaipur), one private copy per visitor,
and reset.

**Must export (from `index.ts`):**
- `getVisitorStoreId()`: the calling visitor's store id, from the `ns_store` cookie set by `proxy.ts`.
- `ensureStore(storeId)`: create the visitor's copy on first visit (the owner layout calls it).
- `resetStore(storeId)`: restore one copy exactly, with a new demo run id. Used by `POST /api/demo/reset`.
- `resetAllStores()`: wipe every copy and recreate `st_local`. Used by `npm run db:reset`.
- `cleanupIdleStores(days)`: delete copies nobody opened for `days` days.
- `getDemoStoreStatus(storeId)`, `buildDemoSeed(storeId, today, runId)`, `DEMO_CATALOG`.

**How the seed works (`seed.ts`):** pure and deterministic (seeded random), so a reset gives identical rows; only
`demoRunId` changes. It builds 8 products (kaju katli, ladoo, ghewar and more), 90 days of simulated sales (a daily
counter-sales line for walk-ins paid by UPI QR and cash, plus about 650 phone and WhatsApp orders paid by UPI, more at
weekends; UPI to a shop has no fee), Doodhwala Dairy's milk bill about ₹60,000 every 10 days (last Mon 30 Nov), rent
(₹35,000 on the 10th), staff pay (₹90,000 on the 7th), Ghee Shakkar Traders (₹42,000 on the 18th, up from ₹39,000),
weekly gas cylinders, electricity, GST, the bhatti loan EMI, the UPI soundbox's ₹499 rental, a few transfers to
Lakshmi's savings, Shubh Vivah Caterers' unpaid ₹48,000 wedding order, twelve khata households (₹5,350), a
no-consent unpaid order, three risky orders, the month page's goals and the team's requests (in Hinglish, as they'd
send them on WhatsApp). The dairy and the soundbox are found from the history by lib/forecast; the rest are
confirmed. The opening balance is worked back so the balance at the start of `DEMO_TODAY` (Thu 3 Dec 2026) is
₹67,968.47, which makes Thu 10 Dec exactly ₹7,000 short. `DEMO.md` has every number.

Tests: `seed.test.ts` (determinism, store ids, the story's rows, a balance that never goes negative) and
`copies.test.ts` (per-visitor copies and reset).
