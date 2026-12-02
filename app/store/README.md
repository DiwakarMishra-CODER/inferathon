# app/store/

The customer's side of the demo shop, paid by simulated UPI (`lib/upi`). No real money moves, and every page says so.

| Path | What it does |
|------|--------------|
| `page.tsx` | The product list. "Pay by UPI" posts to `checkout`. |
| `checkout/route.ts` | Creates the order and a UPI payment request (carrying the visitor's storeId), records the attempt, opens the pay page. |
| `pay/[id]/page.tsx` | The payment link a customer opens, from the shop or from a reminder. Stands in for their UPI app: the amount is fixed; Pay, a failing payment, or Decline. Shows the `upi://pay` link a real app would open. |
| `pay/[id]/simulate/route.ts` | The button press: the simulated provider's signed callback, checked and recorded exactly like one arriving at `/api/upi/callback`. |
| `paid/page.tsx` | What was paid, the UTR, and that UPI takes no fee. |
