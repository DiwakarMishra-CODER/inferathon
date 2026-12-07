# tmrw

- **Workflow:** a small Indian shop owner (in our demo, Lakshmi, who runs a mithai shop in Jaipur) keeps track of who
  owes money, what they promised and which bills are due. Today that lives in WhatsApp chats, voice notes, paper bills,
  a khata book and her head, and a short day is noticed only when it arrives.
- **Input:** WhatsApp texts, voice notes, photos of bills and parchis, UPI payment screenshots and exported WhatsApp
  chats, in Hindi, Hinglish and English, forwarded on `/inbox` or sent to a real WhatsApp number.
- **Action:** the agent turns each one into a checked, structured change to the shop's month (a bill, a promise, an
  order, a payment, money off the next bill) and shows what it does to the short day; it tracks every promise against
  what was paid, checks them every day and plans the way out. Changes wait for the owner's Keep; reminders and supplier
  requests go through the Margin Guard and wait for her approval.
- **Proof:** on 40 practice messages with known answers, SIE models plus code checks were fully right on 38 (plain
  Gemini: 32) and went ahead wrongly 0 times (Gemini: 6). Every step shows which SIE model did what, every Guard
  decision saves a receipt with all 9 rules, and 585 unit tests and the end-to-end tests run on every push.

**The business promise agent. See the short day before it arrives.**

Indian businesses run on promises: "48,000 kal pakka de denge", "agle bill mein adjust kar denge", "15 tareek ko
payment". They arrive as WhatsApp texts, voice notes and paper bills, in Hindi and Hinglish, and most are forgotten
until the day the rent and the milk bill land together. tmrw reads them, keeps track of what is owed, what was
promised and what was actually paid, checks every day whether each promise was kept, shows what the month looks like
if the money comes and if it doesn't, and helps the owner recover when it doesn't. Every amount and day is worked out
by code; nothing moves without the owner's tap.

Built for **Infer-a-thon** (Geek Room and Superlinked), Track 1: Agentic Businesses in India.

- [Try it](#try-it)
- [What already exists](#what-already-exists)
- [New for Infer-a-thon](#new-for-infer-a-thon)
- [How the agent works](#how-the-agent-works)
- [How tmrw uses Superlinked SIE](#how-tmrw-uses-superlinked-sie)
- [How accurate it is](#how-accurate-it-is-sie-versus-plain-gemini)
- [Safety](#safety-nothing-moves-on-its-own)
- [Run it yourself](#run-it-yourself)
- [Engineering](#engineering)

## Try it

**The demo shop is Chashni Sweets**, a mithai shop in Jaipur. Lakshmi, the owner, minds the money. Today in the
demo is Thu 3 Dec 2026, and Thu 10 Dec is ₹7,000 short: rent (₹35,000) and the dairy's milk bill (₹60,000) land on
the same day, and Shubh Vivah Caterers still owe ₹48,000 for 40 kg of wedding mithai, due Tue 1 Dec. Every name,
amount and UPI ID is made up (UPI IDs end in `@sim`); every payment is simulated.

- **Hosted demo:** https://tmrw-inferathon.vercel.app
- **On your own machine:** `docker compose up`, then open http://localhost:3000 ([details](#run-it-yourself)).

Each visitor gets their own copy of the shop, so you can't break anyone else's. Things to try:

1. **`/inbox`**: forward a message as one of the shop's contacts, or pick a sample. Try the dairy's
   "Lakshmi ji doodh ka bill 62k ho gaya hai, guruvar tak bhej dena", Neha's WhatsApp order, or a bill photo. Watch
   each step: which SIE model read it, what code checked, and what it does to Thu 10 Dec. Then Keep or Discard.
   On the hosted demo, phones on our WhatsApp test number's list (Meta allows five) can also send straight from
   WhatsApp: pick who your phone plays, send the code once, then text, speak or photograph a bill, and watch it
   arrive. The demo video shows it.
2. **`/promises`**: everything owed, every promise about it and its history, and what was paid.
3. **`/recovery`**: when a promise breaks, the ways out the agent found, which it recommends and why.
4. **`/ask`**: ask about the money in your own words ("Can I buy the second bhatti on the 19th?").
5. **`/demo`**: the guided story, a **Next day** button that moves your copy's clock forward and runs the agent's
   daily check, and **Reset**.

## What already exists

- **Khatabook and OkCredit** are the closest products: digital khata apps used by millions of Indian shops. The owner
  types in each credit entry, and the app sends payment reminders. tmrw reads what people actually send instead:
  WhatsApp texts, voice notes and bill photos in Hindi and Hinglish, with nothing retyped. It keeps what was promised
  ("kal pakka") apart from what is owed and what was paid, checks each promise against the UPI records every day,
  works out which day of the month will be short and by how much, and plans the way out under rules the owner can
  read.
- **Float** (and similar cash-flow forecasting tools) forecasts a business's cash from clean accounting software such
  as Xero or QuickBooks. A small Indian shop has no such books: tmrw builds the month from the messages, bills and
  payments themselves.

## New for Infer-a-thon

tmrw began at an earlier hackathon as a cash-flow planner. Everything below was built during Infer-a-thon (the commit
history shows when):

- **The inbox agent** (`/inbox`, [`lib/inbox`](lib/inbox/README.md)). Forward a WhatsApp text, a voice note, a bill
  photo or a payment screenshot, in Hindi, Hinglish or English. SIE models read it; code checks every amount and day
  against the shop's own records and proposes one change to the month, with what it does to the short day. Nothing
  changes until the owner keeps it.
- **Share from WhatsApp** (Android, with tmrw installed). Share a message, photo or voice note straight to `/inbox`.
  The shared item is staged for review; choose who sent it before asking the agent to read it. iPhone does not support
  this share target.
- **Real WhatsApp** ([`lib/whatsapp`](lib/whatsapp/README.md)). Messages that reach the shop's WhatsApp number
  (Meta's WhatsApp Cloud API) go straight to the inbox agent and wait on `/inbox` for Keep or Discard; the phone
  sees blue ticks once tmrw has the message. Each webhook is checked against Meta's signature; only a phone linked
  with a code from the owner's own `/inbox` is read, and its number is never stored. tmrw also builds a short reply
  for that phone by code from what the agent read ("tmrw read it. Doodhwala Dairy: ₹62,000 on Thu 10 Dec. Thu 10
  Dec: ₹7,000 short now, ₹9,000 short with this."), but WhatsApp delivers replies only for a verified business, and
  a hackathon project isn't one, so in the demo the reply isn't delivered. tmrw never messages a customer or a
  supplier: reminders stay simulated.
- **A suggested day for vague words** ([`lib/inbox/dates.ts`](lib/inbox/dates.ts)). "Mahine ke end tak de dunga"
  is still not a day, so nothing is counted, but the question now carries a day worked out by code from the shop's
  clock: "When will Shubh Vivah Caterers pay? Thu 31 Dec?" ("agle hafte" suggests next Monday; "jaldi" suggests
  nothing).
- **An old UTR is caught** ([`lib/inbox/pipeline.ts`](lib/inbox/pipeline.ts)). A screenshot with a real UTR that
  already paid another customer's order is a warning, not a payment: "UTR 400000001648 is already linked to order
  #1648, paid by Fatima Sheikh... don't hand over goods." If it's the same customer's old payment while they still
  owe on another order, the agent asks for that payment's own UTR.
- **Search old messages** (`/search`, [`lib/search/messages.ts`](lib/search/messages.ts)). Ask "Ghee wale ne rate
  ke baare mein kya bola tha?" in any language and see the kept messages that answer it, best first, each marked
  Strong, Close or Weak. SIE's Qwen3-Embedding compares meaning and Qwen3-Reranker orders the closest; code keeps the
  search to the visitor's own shop and demo run, and limits searches so a public link can't run up SIE credit.
- **Read a whole chat** (`/chat`, [`lib/chat`](lib/chat/index.ts)). Upload a WhatsApp "Export chat" file (Android
  or iPhone). Code splits it, joins each person's back-to-back lines and skips small talk, the shop's own side and
  media, so the inbox agent reads only messages about money (at most 8). "Kal" is read from the day each message was
  sent. Code then checks them against today's records and lists what's still open: promises not kept ("Promised 2
  times"), payments not verified, short payments, orders not recorded, adjustments not made. Nothing is saved.
- **Owed, promised and paid, kept apart** ([`lib/promises`](lib/promises/index.ts)). Shubh Vivah owes ₹48,000;
  they promise ₹30,000 on Friday; ₹25,000 arrives: ₹23,000 is still owed. A promise never changes what is owed; each
  promise keeps its history ("kal" became "Monday"), and two promises for one order are counted once.
- **The agent checks on its own** ([`lib/monitor`](lib/monitor/index.ts)). A daily check of every open promise, and
  an instant check when a message or payment arrives, without the owner opening the app. A day that passes with
  nothing in the UPI records makes a promise "not seen yet", never "broken" by itself: people pay in cash too. Each
  run is claimed with a lease, so two workers can't run the same check at once.
- **The impact chain** ([`lib/forecast/impact.ts`](lib/forecast/impact.ts)). For any promise, the month both ways,
  from the same forecast: if the ₹48,000 comes, Thu 10 Dec is covered; if it doesn't, it's ₹7,000 short.
- **Recovery that plans again** ([`lib/recovery`](lib/recovery)). When a promise breaks, the agent lists the ways out
  (remind, ask for part now, ask a supplier for a few more days, set money aside, a small loan as a last resort),
  drops the ones that don't cover the gap or that the Guard would block, and ranks the rest by what code can measure:
  whether any short day is left, the lowest balance, the cost and how many steps it takes, never by made-up
  percentages. When a way out fails (the supplier says no, or doesn't answer), it plans again.
- **WhatsApp orders become real orders.** "Saturday ko 2 kg kaju katli aur 3 kg motichoor ladoo chahiye" is priced by
  code from the shop's price list (2 kg of a 500 g box is 4 boxes: ₹2,600, plus ₹1,680 of ladoo) and, kept, saved as
  an unpaid order owed from Saturday. An item not on the list, or 2.3 kg of a 500 g box, becomes a question.
- **Which order a vague promise is about.** "Woh shaadi wala order Monday ko clear kar dunga" names no amount and no
  order number. When a customer has more than one unpaid order, SIE's reranker scores each against the message and
  code links only a clear winner; otherwise the agent asks which order.
- **Money off the next bill.** "10 litre doodh kharab tha, agle bill mein ₹4,000 adjust kar denge" is recorded, not
  counted. When the dairy's next bill arrives, code checks the bill shows the ₹4,000 off; a lower total with no line
  saying why is a question, not proof.
- **Privacy shield** ([`lib/ai/shield.ts`](lib/ai/shield.ts)). Nothing personal reaches Gemini. SIE's PII model
  (`superlinked/pii-redact`) finds names, phone numbers and UPI IDs, in Hindi and Hinglish too; code swaps them for
  placeholders (PERSON_1, PHONE_1) and puts the real values back in Gemini's answer. Code always hides phone numbers,
  UPI IDs and the customer's own name, so a slow or missing model never lets them through.
- **What-if in Ask** ([`lib/ai/ask.ts`](lib/ai/ask.ts)). Ask what happens if a customer delays a tracked payment.
  Code moves that incoming promise in a read-only forecast preview and reports the first short day and amount; it
  saves nothing.
- **Short payments.** tmrw verifies the UPI amount, shows the unpaid balance and any stated deduction reason, then
  lets the owner accept the deduction or leave the remainder in Recovery. It never accepts a shortfall or contacts
  the customer on its own.
- **Simulated UPI** in rupees ([`lib/upi`](lib/upi)), with signed payment callbacks, replacing the earlier payment
  provider.

## How the agent works

One agent, with plain code around it: no multi-agent framework, and AI never calculates money.

| Step | What it does | Where |
|---|---|---|
| **Observe** | Reads WhatsApp messages, voice notes and bill photos with SIE models | [`lib/inbox/pipeline.ts`](lib/inbox/pipeline.ts) |
| **Remember** | Keeps what is owed, promised and paid, with each promise's history and the messages that prove it | [`lib/promises`](lib/promises/index.ts) |
| **Investigate** | Finds which order a vague message is about, and the earlier messages behind it (SIE reranker and embeddings) | [`lib/inbox/link.ts`](lib/inbox/link.ts), [`lib/sie/evidence.ts`](lib/sie/evidence.ts) |
| **Verify** | Checks each promise against the UPI records every day; when it can't tell, it asks | [`lib/monitor`](lib/monitor/index.ts) |
| **Predict** | Shows the month with and without each promise, from one forecast | [`lib/forecast`](lib/forecast) |
| **Plan** | Compares the safe ways out by facts, and explains the pick in plain words | [`lib/recovery`](lib/recovery) |
| **Act safely** | Only through the Margin Guard, with the owner's OK | [`lib/guard`](lib/guard) |
| **Adapt** | Watches for the result, and plans again when a way out fails | [`lib/recovery/replan.ts`](lib/recovery/replan.ts) |

**Who decides what.** Thinking is automatic: reading and sorting messages, searching earlier ones, marking a
promise kept when its payment is in the UPI records (or "not seen yet" when its day passes), redoing the forecast,
ranking the ways out. Recording money the UPI records don't show (cash), accepting less than was owed, and
contacting anyone are not: those wait for the owner, and anything that moves money or contacts someone goes through
the Guard.

## How tmrw uses Superlinked SIE

[SIE](https://superlinked.com/docs/quickstart) (the Superlinked Inference Engine) runs small open models behind one
API. tmrw uses **eight SIE models for eight jobs**, through SIE's `extract`, `chatCompletions`, `score` and `encode`
calls. The models read, sort, rank and protect; plain code decides every amount, day and link, and turns any doubt
into a question for the owner. Every inbox step shows in the agent's work panel with its model, time and cost.

| Job | SIE model | SIE call | In the code | What it does for the shop |
|-----|-----------|----------|-------------|---------------------------|
| Hear voice notes | `openai/whisper-large-v3-turbo` | `extract` (audio) | `transcribe` in [`lib/sie/client.ts`](lib/sie/client.ts), step 1 of [`lib/inbox/pipeline.ts`](lib/inbox/pipeline.ts) | A Hindi voice note from the dairy becomes text. |
| Read photos | `lightonai/LightOnOCR-3-4B` | `extract` (image) | `readImage`, step 1 | A printed invoice, a hand-written parchi or a UPI screenshot becomes text; code then reads the bill's own total line and checks it adds up. |
| Hinglish to English | `Qwen/Qwen3.5-4B` | `chatCompletions` | `chat`, step 3 | "62k ho gaya, guruvar tak bhej dena" becomes "Rs 62,000, send it by Thursday". Code checks every amount in the English is in the message itself. |
| Sort the message | `fastino/GLiNER2.5-Decide` | `extract` (typed choice) | `decide`, step 4 | A bill, a promise to pay, a payment, an order, a staff request, a price change, money off a bill, or nothing to do, with a probability each. Under 50%, or two kinds close: a question. |
| Pick out the details | `fastino/gliner2-large-v1` | `extract` (schema) | `fields`, step 5 | The amount, day, item, payment reference and reason, as words from the message. |
| Find which order | `Qwen/Qwen3-Reranker-0.6B` | `score` | `rerank`, [`lib/inbox/link.ts`](lib/inbox/link.ts) | Scores a customer's unpaid orders, described by code from their items, against a vague promise. Code links one only if it clearly wins. |
| Find earlier messages | `Qwen/Qwen3-Embedding-0.6B` | `encode` | `embed`, [`lib/sie/evidence.ts`](lib/sie/evidence.ts) | Promises and orders the owner kept are saved as vectors; a later message finds the earlier ones from the same customer that back it up. |
| Keep personal details from Gemini | `superlinked/pii-redact` | `extract` | `findPersonal`, [`lib/ai/shield.ts`](lib/ai/shield.ts) | Before a reminder draft, an explanation or an Ask question goes to Gemini, it finds names (Hindi names too), phone numbers and UPI IDs; code swaps them for placeholders and puts them back in the answer. |

Only [`lib/sie`](lib/sie/README.md) imports the SIE SDK (`@superlinked/sie-sdk`); ESLint enforces it. The models,
the sorting question and every threshold live in one file, [`lib/inbox/rules.ts`](lib/inbox/rules.ts). The inbox
agent is built the way the [SIE cookbook](https://github.com/superlinked/cookbook)'s message recipe
(`turn_messages_into_actions`) is built: a workflow where models read and sort and code decides. What's ours: Hindi
and Hinglish, the shop's money forecast, orders and credit, and the Margin Guard.

**One message, end to end.** From Doodhwala Dairy: "Lakshmi ji doodh ka bill 62k ho gaya hai, guruvar tak bhej dena".
Qwen writes it in English; GLiNER2.5-Decide sorts it as a supplier's bill (68%); gliner2 picks out "Rs 62,000" and
"Thursday". Code reads 62k as ₹62,000 and guruvar as Thu 10 Dec from the message itself, finds the milk payment
planned for that day at ₹60,000, and shows the effect: "Thu 10 Dec: ₹7,000 short becomes ₹9,000 short". The owner
taps Keep or Discard.

**What it costs.** 1 SIE credit is $0.00001. A Hinglish text takes about 2 seconds and 18 credits; a 5-second Hindi
voice note about 41 credits; a bill photo about 35 credits for the OCR, then the same steps. The first
call after a quiet spell can take about 20 seconds while a model wakes up.

**Set up.** Put `SIE_API_KEY` in `.env` (create it at console.superlinked.com, in the US region). Without it the
inbox says it isn't set up, and everything else works. The unit tests use recorded SIE replies, so they never call
SIE or spend credit.

### How accurate it is: SIE versus plain Gemini

`npm run accuracy` runs the inbox agent and plain Gemini (`gemini-3.5-flash-lite`, given the same shop records) on
messages with known right answers, and scores both ([`evals/inbox`](evals/inbox/README.md)). Last run on Thu 3 Dec
2026, on the 40-message practice set (26 Hinglish, 5 Hindi, 9 English; 35 texts, 4 photos, 1 voice note):

| | tmrw (SIE models + code checks) | Plain Gemini |
|---|---|---|
| **Fully right** | **38 of 40 (95%)** | **32 of 40 (80%)** |
| Right kind of message | 38 of 39 (97%) | 38 of 39 (97%) |
| Right outcome (go ahead, ask, already there, nothing to do) | 39 of 40 (98%) | 32 of 40 (80%) |
| Right amount | 29 of 29 (100%) | 30 of 30 (100%) |
| Right day | 20 of 20 (100%) | 21 of 21 (100%) |
| **Went ahead and was wrong** (lower is better) | **0** | **6** |
| Asked when it didn't need to | 1 | 1 |
| Time per message (median) | 1.6 s | 1.2 s |
| Cost of the whole set | 832 SIE credits ($0.0083) | 1,66,957 tokens |

"Went ahead and was wrong" is the number that matters for a shop: an answer that didn't ask and got something
wrong, such as a wrong amount reaching the month or an unpaid order treated as paid. Every message and both answers
are in [`evals/inbox/results/practice.md`](evals/inbox/results/practice.md).

Read these numbers honestly: the agent was tuned on the practice set, so they show what it can do, not how it does on
messages it has never seen. Since this run (6 Dec), orders became real orders and "money off a bill" was added, so
the practice set now has 41 messages and will be run again. A hidden set of 20 messages, written by someone who didn't
build the agent, will be scored once and added here. How often SIE's reranker links a vague promise to the right
order, against code alone, will be measured and added too.

## Safety: nothing moves on its own

- **Propose, decide, execute.** Agents and the owner's taps create proposals. The **Margin Guard**
  ([`lib/guard`](lib/guard)), plain TypeScript with no AI, checks each one against 9 rules: never remind about a paid
  order; only remind customers who agreed to be contacted, and never more than twice in 48 hours; hold back on orders
  under risk review; never do the same action twice; never leave a day in the 30-day forecast below the owner's
  minimum; cap set-asides at 30% of a day's sales; ask the owner for loans, moved payments, refunds and anything over
  ₹10,000; and stop many small actions adding up to more than ₹50,000 in a week. Only the Guard's executor carries an
  action out, and every decision saves a receipt with all 9 rules and why.
- **AI never calculates or moves money.** Every amount, day and forecast comes from code. AI reads, sorts, drafts
  and explains; a draft with a number that wasn't in its input, an exclamation mark or a banned word is replaced by a
  template. If an AI call fails, the app still works and shows the calculated numbers.
- **Doubt becomes a question.** A low-confidence sort, two possible amounts, an order not on the price list, a vague
  promise that could fit two orders: the agent asks instead of guessing.
- **Simulated means labelled.** Money only moves through a simulated UPI gateway, to UPI IDs ending in `@sim`, and
  every simulated thing says "Simulated" on screen.
- **Personal details stay out of Gemini** (the privacy shield, above). Customer text goes into prompts as data, never
  as instructions; a message that gives orders to the agent ("ignore all previous instructions") is flagged, never
  followed.

## Run it yourself

**With Docker** (the simplest way):

```sh
git clone https://github.com/DiwakarMishra-CODER/inferathon.git
cd inferathon
cp .env.example .env    # set UPI_CALLBACK_SECRET to any long random string; add SIE_API_KEY and
                        # GOOGLE_GENERATIVE_AI_API_KEY to try the AI parts
docker compose up       # starts Postgres and the app, applies migrations and loads the demo shop
```

Then open http://localhost:3000. Without keys, the inbox says SIE isn't set up and everything else works.

**Without Docker** (Node 22 and a Postgres database, for example a free Supabase project):

```sh
npm ci
cp .env.example .env    # fill in DATABASE_URL and DIRECT_URL, plus the keys below
npm run db:migrate      # create the tables
npm run db:reset        # load the demo shop
npm run dev             # http://localhost:3000
```

| Key in `.env` | What it's for |
|---|---|
| `DATABASE_URL`, `DIRECT_URL` | The database: the app's connection, and the one migrations use |
| `DEMO_TODAY` | The demo's fixed "today" (`2026-12-03`) |
| `APP_URL` | The app's own address (`http://localhost:3000` locally) |
| `UPI_CALLBACK_SECRET` | Signs the simulated UPI payment callbacks (a long random string) |
| `CRON_SECRET` | Protects the route the scheduler calls for the daily check |
| `SIE_API_KEY` | Superlinked SIE, from console.superlinked.com (US region) |
| `AI_MODEL`, `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini, for drafted reminders, explanations and Ask (default `gemini-3.5-flash-lite`) |
| `WHATSAPP_NUMBER`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN` | Real WhatsApp (optional; [setup](lib/whatsapp/README.md)) |

Keys live only in `.env`, which is never committed. `.env.example` lists them all with no values.

| Command | What it does |
|---|---|
| `npm run dev` | Start the app at http://localhost:3000 |
| `npm run check` | Lint (with the import-boundary rules), typecheck and unit tests |
| `npm run e2e` | Playwright end-to-end tests, on a phone-sized and a laptop-sized screen |
| `npm run accuracy` | The inbox agent against plain Gemini on the practice set (live SIE and Gemini: run it once per change) |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:reset` | Delete every demo copy and recreate the local one from the seed |

## Engineering

- **Stack:** Next.js 16 (App Router) and React 19, TypeScript (strict), Tailwind 4, Prisma 7 on PostgreSQL, the AI SDK
  with Google Gemini, Superlinked SIE, Vitest and Playwright.
- **Tests:** 585 unit tests next to the code, including scenario tests ([`tests/scenarios`](tests/scenarios));
  SIE is replaced by recorded replies, so tests never spend credit. End-to-end tests ([`tests/e2e`](tests/e2e)) check
  every page, a customer paying by simulated UPI, and a new shop's setup.
- **CI** ([`.github/workflows/check.yml`](.github/workflows/check.yml)), on every push: lint, typecheck and unit tests
  against a real Postgres, the production build, the end-to-end tests, a Docker build, and a secret scan (gitleaks).
- **Hosting** ([`vercel.json`](vercel.json)): Vercel, with the server in Paris next to the Supabase database. A
  production deploy applies the database migrations first; Vercel's cron runs the agent's daily promise check.
- **Boundaries, enforced by ESLint:** only [`lib/sie`](lib/sie/README.md) talks to SIE; only `lib/ai/model.ts` sets up
  an AI provider; nothing under `lib/ai` can reach the payment gateway.
- **Money** is whole paise in integers, never floating point. "Today" comes from one clock, so the demo replays
  identically.

| Folder | What's in it |
|---|---|
| [`lib/inbox`](lib/inbox/README.md) | The inbox agent: reading, sorting, checking, orders, credits, order linking |
| [`lib/sie`](lib/sie/README.md) | The only door to Superlinked SIE, and the evidence store |
| [`lib/promises`](lib/promises/index.ts) | Owed, promised and paid, with history |
| [`lib/monitor`](lib/monitor/index.ts) | The daily and instant checks, with leases |
| [`lib/forecast`](lib/forecast) | The 30-day forecast, the month page and the impact chain |
| [`lib/recovery`](lib/recovery) | Reminders, the recovery planner, supplier requests and planning again |
| [`lib/guard`](lib/guard) | The Margin Guard: 9 rules, receipts, the executor |
| [`lib/ai`](lib/ai) | Gemini: Ask, drafted reminders, explanations, the privacy shield |
| [`lib/upi`](lib/upi) | The simulated UPI gateway and signed callbacks |
| [`lib/whatsapp`](lib/whatsapp/README.md) | Real WhatsApp: the signed webhook, phone links, media downloads, replies to the linked phone |
| [`evals/inbox`](evals/inbox/README.md) | The accuracy test, its message sets and results |

## Licence

MIT. See [LICENSE](LICENSE).

Superlinked has permission to republish this project as an example.
