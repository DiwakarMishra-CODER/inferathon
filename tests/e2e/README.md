# tests/e2e/

Playwright tests against a running app (it starts `npm run dev` unless `E2E_BASE_URL` is set). Projects: `phone`
(390 wide) and `laptop` (1280 wide). They need a database: the demo shop is created on the first visit.

- `smoke.spec.ts`: every page renders, and each visitor gets their own copy of the shop; the search page shows
  results from a mocked search route; the chat page splits the sample chat for real and shows a mocked report.
- `upi-payment.spec.ts`: a customer orders on the shop page and pays by simulated UPI: a failed try then full payment,
  or a part payment that leaves the remaining balance visible.
- `real-merchant.spec.ts`: a new merchant registers, sets up their shop, adds a transaction and sees the forecast.
