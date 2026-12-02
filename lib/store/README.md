# lib/store/


**What goes here:** the visitor's shop data: the catalogue, recent orders, the settings, and payment records.
lib/store never talks to a payment provider: the payment routes and the Guard's executor handle the (simulated) UPI
payment, then record what happened here.

**Exports (from `index.ts`):** `listProducts`, `listRecentOrders`, `getStoreSettings`, `saveStoreSettings`,
`saveSetupAnswers`; `startStoreCheckout`, `recordAttempt`, `findAttempt`, `recordPaid`, `recordFailed`,
`recordDeclined`, `getPaidOrder`, `applyPaymentEvent` (stores the event id once, then applies it).

**Payments:** each UPI payment request is a `PaymentAttempt` row (an order can have several: the shop's own link,
then a fresh link in each reminder). What an event does is in `transitions.ts`, pure, so the customer's return from the
payment page and the payment event can arrive in either order, or twice, with the same result. A payment puts what
arrived in the ledger (dated today) once, keyed by its UTR; the forecast counts it. UPI payments to a shop carry no
fee, so what arrived is the full amount.

Tests: `transitions.test.ts`.
