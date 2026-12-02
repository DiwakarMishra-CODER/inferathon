# lib/upi/

**What goes here:** the simulated UPI gateway, the one place money "moves", and its signed payment callbacks. It
stands in for a UPI payment provider. Nothing here reaches a bank or a real UPI app; every screen that shows its
work says "Simulated". ESLint lets only `lib/guard`, `app/api/upi` and `app/store` import it, never `lib/ai`.

## Files

| File | What it does |
|------|--------------|
| `gateway.ts` | Payment links for customers (`createPaymentRequest`: a pay page plus a `upi://pay` link for a QR code), paying a supplier (`payToUpiId`), refunds (`refundPayment`). |
| `callback.ts` | What the provider sends back: `simulatePaymentCallback`, `simulateRefundCallback`, signed with HMAC-SHA256; `verifyCallback`, `normalizeEvent` and `handleCallback` on the receiving side. |

## Safety

- **Same request, same answer.** Every id comes from the action's idempotency key (which carries the demo run id), so
  a retry or double click returns the same link or payment, never a second one.
- **Never a real account.** `payToUpiId` refuses any UPI ID that doesn't end in `@sim`, and anything over UPI's
  ₹1,00,000 limit for one payment.
- **Signed callbacks.** A callback whose signature doesn't match changes nothing. Each event has an id, and
  `lib/store` records an id only once, so a repeated callback changes nothing either. The key is
  `UPI_CALLBACK_SECRET`; outside production a fixed development key is used when it isn't set, and in production
  callbacks are refused without it.
- **No fee.** UPI payments to a shop carry no fee: the full amount arrives.

## Swapping in a real provider

A real UPI provider (with its own payment links, payouts and webhooks) would replace the bodies of `gateway.ts` and
the signature check in `callback.ts`. Nothing else changes: the Guard's executor, the callback route and `lib/store`
only use the functions above.

Tests: `upi.test.ts` (amounts, same key same id, @sim only, signatures, events read once).
