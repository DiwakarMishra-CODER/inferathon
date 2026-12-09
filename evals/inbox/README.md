# evals/inbox/: how accurate is the inbox agent?

A test set of forwarded messages, each with the right answer, and a script that runs three readers on every message
and scores them the same way: **our agent** (SIE models plus code checks, `lib/inbox`), **Gemini in our agent** (the
same `lib/inbox` code and checks, with Gemini doing each SIE model's job: `gemini-sie.ts`), and **plain Gemini** (one
ordinary prompt with the same shop records and the same answer rules). The latest results are in `results/<set>.md`.

## Run it

```
npm run accuracy                          # the practice set, all three readers
npm run accuracy -- --set <name>          # another set: evals/inbox/<name>.json
npm run accuracy -- --only agent          # one reader (agent, checks or gemini); the others' saved answers are kept
npm run accuracy -- --cases dairy-62k,upi-fake    # only these messages; the rest are kept from the last run
npm run accuracy -- --rescore             # no models: score the saved answers again (after fixing an answer)
```

It needs `SIE_API_KEY` (and, for the baseline, `AI_MODEL` and `GOOGLE_GENERATIVE_AI_API_KEY`) in `.env`. It reads
only those keys, never the database: it runs on the demo shop, in memory, on Thu 3 Dec 2026. 41 messages cost about
$0.02 of SIE credit and 41 Gemini requests (spaced out to stay inside the free limits, so about 8 minutes). Run it
once per change, not in a loop.

## What's scored

Each message's right answer (`expect`) is what a careful shop manager would do, worked out from the shop's records
(DEMO.md), never from what the agent said.

| Part | Means |
|---|---|
| `kind` | What it's about: `supplier_bill`, `payment_promise`, `payment_made`, `customer_order`, `staff_request`, `price_change`, `nothing_to_do`. A list means any of them is right. |
| `status` | `CHECKS_PASSED` (go ahead), `QUESTION` (ask the owner first), `MATCHES_EXISTING` (already on the month, or already paid), `NO_ACTION`. A list means any of them is right. |
| `change` | What going ahead does: `UPDATE_PAYMENT`, `ADD_PAYMENT`, `EXPECT_MONEY`, `ADD_GOAL`, `NOTE`. |
| `amount` | Whole rupees (62000 is ₹62,000): a bill's amount, the promised amount, the most a staff request may cost, the amount paid; for a price change, the usual bill after it. |
| `date` | `YYYY-MM-DD`: the payment's day, the promised day, the day an order is wanted. |

Leave a part out to not score it; `null` means "there shouldn't be one". A message is **fully right** when every part
given is right. **Went ahead and was wrong** counts answers that didn't ask and got something wrong (a wrong amount
reaching the month, an unpaid order treated as paid, a bill dropped as nothing to do): the number that matters most.
**Asked when it didn't need to** costs the owner a tap, never money.

## The sets

- `practice.json`: 41 messages written by the team (27 Hinglish, 5 Hindi, 9 English; 36 texts, 4 photos, 1 voice
  note). The agent was tuned on these, so they show what it can do.

## Results so far (practice set, 41 messages, final code)

Our agent re-run on 9 Dec 2026 (same answers as on 7 Dec); Gemini in our agent run on 9 Dec; plain Gemini on 7 Dec.

| | Our agent (SIE + code checks) | Gemini in our agent (same code checks) | Plain Gemini (`gemini-3.5-flash-lite`) |
|---|---|---|---|
| Fully right | **37 of 41 (90%)** | 27 of 41 (66%) | 28 of 41 (68%) |
| Went ahead and was wrong | **0** | 2 | 5 |
| Asked when it didn't need to | 2 | 8 | 1 |
| No answer (an error) | 0 | 0 | 2 |
| Time per message (median) | 1.7 s | spaced out for Gemini's free limits | 1.5 s |
| Cost of all 41 | 873 SIE credits ($0.0087) | Gemini's free tier | 1,73,336 tokens |

The code checks alone make Gemini safer (2 wrong go-aheads instead of 5) but not more right; the SIE models are what
take the agent from 27 to 37 and from 2 to 0. The agent's thresholds were tuned for the SIE models, which favours them.

The agent's four misses all asked rather than changing anything: the Hindi voice note's "बासठ हज़ार", a day off,
"hisaab kal bhejta hoon" sorted as a price change, and a wrong suggested day on an order it stopped to ask about.

On 3 Dec, on the first 40 messages: our agent 38 of 40 (95%), went ahead wrongly 0 times; plain Gemini 32 of 40
(80%), 6 times.

Every message, with both answers: `results/practice.md`.

**Read this with the first run.** The agent was tuned on these 40. On the first run, before any fix, it was **28 of
40, and went ahead wrongly 7 times**; plain Gemini was 32 of 40, and 6. Gemini's six: it took the fake payment
screenshot as ₹48,000 received, counted a new ₹1,50,000 order as money coming in, added a bill from a sender the
shop doesn't know, acted on a bill the counter boy passed on, and went ahead with no day and with no cost. What the
first run caught in our agent, and what changed (all in code, each with a test in `lib/inbox/pipeline.test.ts`):

- **The English step invented days**: "20 tareek" and "15 tareek" both came back as "the 18th" (it copied the
  example in its instructions). A day from the English is now used only if the message names it too, the same
  check amounts always had; the example is gone.
- **"Bill 61,000" was read as a bill number.** A number after "bill" is money now ("bill no. 1184" is still a
  number).
- **Two amounts, and it took the details model's pick** ("61,000 ya 62,000"; Mohan's "₹90,000 bonus ... 4000 ke").
  Several amounts and nothing in the message saying which: it asks. "9000 ki jagah 9,600" says which.
- **A message with a UTR read as an order** (the English said "1760 items"). A 12-digit UTR means money moved: code
  treats it as a payment made and checks it.
- **A bill passed on by staff, a price change with a new amount, a payment moved with no amount**: now proposed,
  and the first one asks the owner to check with the supplier.
- **Orders aimed at the agent** ("ignore all previous instructions") are flagged to the owner, never followed.
- The sorting model is told what a customer owes ("Pooja Sharma (a customer, owes ₹360)").

Gemini's prompt wasn't changed after the first run. Two scoring decisions were changed after it, both in Gemini's
favour: Shubh Vivah's part payment accepts counting only the firm ₹20,000 (Gemini's answer) as well as asking, and
proposing the amount and day the month already has is no longer counted as going ahead wrongly (Gemini did it once).

## Writing another set

Copy the shape of `practice.json`: `name`, `about`, `today` (`"2026-12-03"`), and `cases`. For each
message:

```json
{
  "id": "short-name-with-hyphens",
  "sender": "Doodhwala Dairy",
  "lang": "hinglish",
  "text": "the message, as it would arrive on WhatsApp",
  "expect": { "kind": "supplier_bill", "status": "CHECKS_PASSED", "change": "UPDATE_PAYMENT", "amount": 62000, "date": "2026-12-10" },
  "why": "One line: what the owner should do, and why."
}
```

- Use the demo shop's people, from DEMO.md: suppliers (Doodhwala Dairy, Ghee Shakkar Traders, Jwala Gas Agency,
  Electricity), customers (Shubh Vivah Caterers, Rohit Malhotra, Fatima Sheikh, Pooja Sharma and the rest), staff
  (Mohan, Raju). Someone the shop doesn't know is fine too: say what should happen.
- Write the way people really write: typos, Hinglish, Hindi, half-sentences, emoji, voice notes, photos. Don't write
  to suit the agent.
- A photo or voice note: put the file in `public/samples/` and give
  `"image": "public/samples/bill.jpg"` or `"audio": "public/samples/note.ogg"` instead of `text`. No real people, bills or accounts: UPI IDs end in `@sim`.
- Work the answer out from the shop's records, not from what you think the agent will say. If two answers are both
  fine (asking or doing nothing, for a scam), give both as a list.
