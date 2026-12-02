# tests/e2e/

Playwright tests against a running app (it starts `npm run dev` unless `E2E_BASE_URL` is set). Projects: `phone`
(390 wide) and `laptop` (1280 wide). They need a database: the demo shop is created on the first visit.

- `smoke.spec.ts`: every page renders, and each visitor gets their own copy of the shop.
- `upi-payment.spec.ts`: a customer orders on the shop page and pays by simulated UPI (a failed try first, then Pay):
  the order is paid, with a 12-digit UTR and no fee.
- `real-merchant.spec.ts`: a new merchant registers, sets up their shop, adds a transaction and sees the forecast.
