# lib/inbox/

**The inbox agent.** The owner forwards what arrived on WhatsApp (a text, a voice note, a bill photo, a payment
screenshot), in Hindi, Hinglish or English. Small models on Superlinked SIE read it; code checks every number against
the shop's own records; the agent proposes one change to the month and shows what it does to the short day. Nothing
changes until the owner keeps it. The page is `/inbox`; the route is `POST /api/inbox`.

It's built the way the [SIE cookbook](https://github.com/superlinked/cookbook)'s message recipe
(`personal/turn_messages_into_actions`) is built: a workflow, not a free-running agent. Models read and sort; plain
code decides. What's ours: Hindi and Hinglish, the shop's money forecast, credit and the khata, and the Margin Guard.

## The steps

| # | Step | Who does it | What it does |
|---|------|-------------|--------------|
| 1 | Read | SIE: `openai/whisper-large-v3-turbo`, `lightonai/LightOnOCR-3-4B` | Voice note to text, photo to text. Only when it isn't text yet. |
| 2 | Who | code (`people.ts`) | Matches the sender to the shop's suppliers, customers and staff. Two possible matches are no match. |
| 3 | English | SIE: `Qwen/Qwen3.5-4B` | Hinglish or Hindi to plain English, amounts as digits. Code then checks every amount in the English is in the message; one that isn't is ignored, and the work panel says so. |
| 4 | Sort | SIE: `fastino/GLiNER2.5-Decide` | What the message asks for, with a probability per kind. Code adds who sent it ("From Mohan (staff, head halwai)") and removes kinds that sender can't send (staff don't place customer orders). Under 50%, or within 15 points of the runner-up: a question. |
| 5 | Details | SIE: `fastino/gliner2-large-v1` | Amount, day, item and payment reference, as words from the message. |
| 6 | Check | code (`numbers.ts`, `dates.ts`) | Amounts and days read by code from the message itself: "62k", "8-9 hazaar", "बासठ हज़ार", "डेढ़ लाख"; "kal", "parso", "guruvar", "18 tareek". A day from the English is used only if the message names it too. Several amounts and nothing saying which ("61,000 ya 62,000"): a question; "9000 ki jagah 9,600" says which. A 12-digit UTR means a payment made. Orders aimed at the agent ("ignore all previous instructions") are flagged, never followed. A speech-to-text slip ("बासत" for "बासठ") becomes a question. AI never calculates money. |
| 7 | Effect | code (`pipeline.ts`, lib/forecast) | The change to the month (a bill's new amount, a promised payment, a want-to-do) and what it does to the short day, before and after. |

Each message ends as **Checks passed**, **Needs your answer** (the question says what), **Already on your month**,
or **Nothing to do**, the SIE cookbook's statuses.

## Keep or discard (`changes.ts`)

What the agent proposes is saved as a `PlanChange` waiting for the owner, and shows dashed on Overview ("From your
inbox, waiting for you"). Nothing in the forecast changes yet.

- **Keep** re-checks the proposal against the shop's records now (the payment is still what it was when the message
  was read; the order is still unpaid; the day hasn't passed), then in one transaction marks it kept, makes the change
  and writes a `FinancialAuditEvent`. A bill's new amount or day updates that payment (`source: INBOX`, with the
  message); a promise to pay counts in the forecast on its day while the order stays unpaid; a staff request becomes a
  Want-to-do goal. Pressing twice keeps it once.
- A **short payment** has two owner choices. Accepting it records an `ACCEPTED_DEDUCTION` for the verified balance
  and settles the order. Asking for the rest leaves the balance outstanding in Recovery; it does not contact the
  customer. Any later reminder and payment link still go through the Guard and request only the amount still owed.
- **Discard** marks it discarded. Nothing changes.
- A kept change records a fact the owner confirmed (the dairy's new bill); it moves no money, so it doesn't go to the
  Margin Guard, whose rules are for money moving. Paying, reminding and loans still go through the Guard.

## What it handles

| Kind | Example | What the agent does |
|------|---------|---------------------|
| Supplier bill | "doodh ka bill 62k ho gaya hai, guruvar tak bhej dena" | Finds the milk payment on Thu 10 Dec, ₹60,000 to ₹62,000: "₹7,000 short becomes ₹9,000 short". |
| Promise to pay | "48000 ka payment kal pakka kar denge" | Finds Shubh Vivah's unpaid order; counted as promised, it covers Thu 10 Dec. With two unpaid orders and no amount that fits one ("woh shaadi wala order"), SIE's reranker (`Qwen/Qwen3-Reranker-0.6B`) scores each order, described by code from its items (`link.ts`); code links only a clear winner, and close scores become "Which order?". |
| Payment made | "Paid Rs 48,000, UTR 612345678901", or a payment screenshot | Checks the money went to the shop's own UPI ID, then checks the UTR and received amount against UPI records. A verified part payment shows the amount received, remaining balance and any stated reason. The owner chooses to accept the deduction or leave the remainder owed. |
| Bill photo | A printed tax invoice, or a hand-written parchi | Reads the bill's own total line (never an item line or the sub total), checks the bill adds up (sub total + GST, or the "=" lines), and takes the day from its "due by" or "tak dena" line. A supplier named at the top of the bill is found even when someone else forwards it. |
| Bill passed on by staff | Raju: "dairy wale bol rahe the 20 tareek wala bill 63,000 hoga" | Finds Doodhwala Dairy in the message and proposes the 20 Dec payment at ₹63,000, asking the owner to check with the dairy first. |
| Payment moved | "18 ki jagah 22 tareek tak de dena" | No new amount: the planned ₹42,000 moves from Fri 18 Dec to Tue 22 Dec. |
| Staff request | "nayi kadhai lagegi, 8-9 hazaar" | Want to do, up to ₹9,000: what buying it today does to Thu 10 Dec, and the first day it fits. |
| Price change | "ghee rate goes up by 5%"; "is Saturday se 9000 ki jagah 9,600" | Works out the next bill on the usual amount: about ₹44,100. A new amount changes the next payment (gas on Sat 5 Dec: ₹9,600). No number: "by how much?" |
| Customer order | "20 kg kaju katli chahiye 15 tareek ko" | Code prices it from the price list (`order.ts`: 20 kg of a 500 g box is 40 boxes, ₹26,000); kept, it becomes a real unpaid order, owed from that day, and a new customer is added with reminders off. For a known customer, the proposal also shows unpaid balances with their due dates and prior orders paid late, calculated from recorded payment dates; either is a reason to ask for half of the new order in advance. An item not on the list, no day, or 2.3 kg of a 500 g box: a question. An advance is checked against UPI first. |
| Money off a bill | "10 litre doodh kharab tha, agle bill mein ₹4,000 adjust kar denge" | Recorded, not counted (`credits.ts`). When that supplier's next bill arrives, code looks for a line taking the ₹4,000 off; a lower total with no line saying why is a question; no sign of it is a warning to ask before paying. |

## Files

`pipeline.ts` (the steps), `documents.ts` (bills and screenshots: OCR's Markdown and HTML tables to plain lines, the
total, adds-up, the due line, UTRs and UPI IDs), `changes.ts` (keep, discard, the list), `rules.ts` (models, thresholds, the sorting question, every instruction: change these
without reading the pipeline), `numbers.ts`, `dates.ts`, `people.ts`, `context.ts` (the shop's records, or the demo
seed without a database), `samples.ts` (the demo's sample messages), `index.ts` (the public API and a per-visitor
limit: 15 messages in 10 minutes, 1,500 a day).

## Tests

`pipeline.test.ts` runs the whole agent on the demo shop with SIE replaced by replies written down in the test:
**recorded** ones from our live SIE test on 2 Dec 2026, and marked **stand-in** ones, as in the SIE cookbook's
self-checks. No key, no credit. `documents.test.ts` and the photo stories in `pipeline.test.ts` use OCR replies recorded from SIE for the demo's four
images (`recorded-ocr.ts`). `changes.test.ts` covers Keep's re-checks and stale short-payment decisions. `numbers.test.ts`, `dates.test.ts` and `people.test.ts` cover the code
checks. How accurate the whole agent is, against plain Gemini: `evals/inbox` (`npm run accuracy`).

## Cost and speed (live, 2 Dec 2026)

A Hinglish text: 4 SIE calls, about 2 seconds and 18 credits ($0.00018). A 5-second Hindi voice note: 5 calls, about
5 seconds and 41 credits. A bill photo or screenshot: OCR about 1.5 seconds and 35 credits, then the same steps. The first call after a quiet spell can take about 20 seconds while a model wakes up: warm
the models before a demo.
