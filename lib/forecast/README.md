# lib/forecast/


**What goes here:** regular payment detection, the 30-day cash forecast (`FORECAST_DAYS` in `engine.ts`), "can I
afford" checks, what-ifs for the Guard, fix-the-gap options, and the month page. Deterministic code only: no AI. All money in paise, "today" from `lib/shared/clock`.

## Files

| File | What it does |
|------|--------------|
| `detect.ts` | Pure. Finds a payee's pattern from past payments; the plain-words summary. |
| `engine.ts` | Pure. Rows in, forecast out: balance, weekday averages, confidence, the day-by-day run, what-ifs. |
| `load.ts` | Reads one store's rows (7 queries, once per request). No database: uses the demo seed in memory. |
| `headline.ts` | The home screen's sentence (code templates). |
| `fixes.ts` | Pure. Up to three ways to cover the first short day (set aside, move a payment, a short-term loan), each checked by re-running the forecast. |
| `month.ts` | Pure. The month page: Must pay, Coming in, Want to do, the focus line, and the Today panel. |
| `history.ts` | Recent payments and what each found pattern rests on. |
| `yours.ts` | `/try`: the forecast and fixes on a visitor's own typed-in numbers. |
| `index.ts` | The public API below. |

Tests: `detect.test.ts`, `engine.test.ts` (fixed round numbers), `demo-story.test.ts` (the seed gives the exact
`DEMO.md` numbers), `headline.test.ts`, `fixes.test.ts`, `month.test.ts`, `yours.test.ts`.

## Public API (`@/lib/forecast`)

- `getForecast(storeId)`: 30 days from today, first shortfall, confidence.
- `getDues(storeId)`: every payment in the next 35 days, each with `readyCents`.
- `getRecurringPayees(storeId)`: regular payees found from history (`DETECTED`) and confirmed ones.
- `confirmRecurringPayee(storeId, payeeId)`: saves the payee's next payments (35 days) as dues.
- `dismissRecurringPayee(storeId, payeeId)`: "Not regular"; its payments leave the forecast.
- `simulateAction(storeId, proposal)`: the forecast if a Guard proposal ran (rule 6). Throws if it names a payment
  that isn't there, so the Guard fails closed.
- `canAfford(storeId, amountCents, date)`: affordable when no day from `date` on ends below the minimum. Throws
  `RangeError` for a past date, more than 35 days out, or an amount of ₹0 or less.
- `getFixOptions(storeId)`: up to three fixes for the first short day (`fixes.ts`); `proposeFix(storeId, fixId)` turns
  one into a Guard proposal.
- `getMonthPlan(storeId)`, `previewDemoMonth()`: the month page.
- `previewDemoStore(scenario)`: the demo store in memory (forecast, dues, found payees, fixes, what-ifs), for tests
  and the landing page.
- `previewDemoForecast(scenario)`: the demo store's real forecast in memory, for tests.
- `buildHeadline(forecast)`.

## How the forecast works

- **Balance at the start of today:** the store's opening balance plus every ledger entry before today.
- **Money in:** the average sales for that weekday over the last 8 weeks (counter sales and UPI orders; UPI to a
  shop has no fee), counting days with no sales as ₹0. Money that already arrived today is added on top (a recovered order).
- **Money out:** scheduled and moved dues, plus the next payments of payees found from history but not confirmed
  yet. A payee the owner dismissed is left out. Confirming writes the same payments as dues, so the numbers
  don't jump.
- **Day state:** short below the minimum balance, tight within the margin above it, otherwise covered.
  `shortByCents` = minimum − closing.
- **Ready:** each day's money above the minimum goes to its payments in order: already paid, bills, loans, the
  supplier, then the owner's own transfer.
- **Confidence:** from how much weekly sales swung over the last 8 weeks (sample standard deviation over the
  average): high up to 20%, medium up to 35%, low above that or with fewer than 4 weeks of history.

## Detection

At least 3 past payments to the same payee, each within 15% of the median amount, with steady gaps: the same
whole number of weeks on the same weekday, monthly within 2 days of the same day of the month, or every N days
within a day. A pattern whose last payment is more than one and a half cycles ago has stopped.

## Contracts for the other tasks

- **UPI payments:** a paid request writes a `SALE` ledger entry dated today with what arrived (the full amount). The
  forecast counts it once, on top of today's expected sales.
- **executor:** `SET_ASIDE` saves a `SetAside` row (the forecast keeps its total back from the owner's
  transfers between its start and the day it's for). `GAP_LOAN` saves a `GapLoan` row and no ledger entry (the
  forecast counts both legs from the row). `MOVE_PAYMENT` and `PAY_SUPPLIER` on a found-but-unconfirmed payment
  create the `Due` row with id `<payeeId>_due_<date>` (`projectedDueId`); the forecast then stops projecting that
  date. A payment that went out today is a ledger `OUT` entry dated today.
- **risk:** a `PENDING` order (payment started, not confirmed) counts as money in today unless it is on risk hold
  or the risk score flags it and the owner hasn't cleared it; those show as `heldInCents` on today. The demo's two
  risky orders (₹24,000 and ₹9,750) would otherwise cover Thu 10 Dec.
