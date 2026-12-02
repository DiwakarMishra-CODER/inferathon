# lib/recovery/

**What goes here:** the Recovery agent (the "reminder helper"). It finds money the shop is owed and PROPOSES
reminders. It never sends anything: every proposal goes to the Margin Guard (`lib/guard`), and the Guard's executor
makes the fresh UPI payment link (simulated, `lib/upi`) and writes approved reminders to the simulated outbox.

**Exports (from `index.ts`):**
- `findRecoveryCandidates(storeId)`: unpaid orders that are due, and failed UPI payments (unpaid first, newest first),
  with consent and reminders sent in the last 48 hours. An order due later (a khata balance that settles on the 31st)
  isn't chased early. Deterministic query, no AI.
- `proposeReminder(storeId, orderId)`: a SEND_REMINDER proposal with the next sequence, its idempotency key and the
  drafted message (`lib/ai` `draftReminder`, checked by code, with a template).
- `runRecoveryAgent(storeId)`: one first reminder per unpaid order not yet handled, each submitted to the Guard. The
  Approvals page runs it when it opens. A big order (Shubh Vivah Caterers' ₹48,000) waits for the owner's OK
  (rule 8); a customer who never allowed contact (Kavita Joshi) is blocked (rule 2).
- `proposeFollowUp(storeId, orderId)`: the next reminder for the same order ("Send a follow-up"), judged by the Guard.
  Story step 4: after the order is paid, it's blocked by rule 1.
- `listOutbox(storeId)`: the simulated outbox, newest first.

Tests: the wording is tested in `lib/ai/reminder.test.ts`, the decisions in `lib/guard/rules.test.ts`.
