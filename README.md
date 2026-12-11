# tmrw

- **Workflow:** a small Indian shop owner (in our demo, Lakshmi, who runs a mithai shop in Jaipur) keeps track of who
  owes her money, what they promised and which bills are due. Today that lives in WhatsApp chats, voice notes, paper
  bills, a khata book and her head, and a short day is noticed only when it arrives.
- **Input:** WhatsApp texts, voice notes, photos of bills and parchis, UPI payment screenshots and exported WhatsApp
  chats, in Hindi, Hinglish and English, forwarded on `/inbox` or sent to a real WhatsApp number.
- **Action:** the agent turns each one into a checked, structured change to the shop's month (a bill, a promise, an
  order, a payment, money off the next bill) and shows what it does to the short day. It tracks every promise against
  what was paid, checks them every day and plans the way out. Changes wait for the owner's Keep; reminders and
  supplier requests go through the Margin Guard, are read by a guard model, and wait for her approval.
- **Proof:** on 41 practice messages with known answers (run 7 Dec), SIE models plus code checks were fully right on
  37 (plain Gemini: 28) and went ahead wrongly 0 times (Gemini: 5). Every step shows which SIE model did what, every
  Guard decision saves a receipt with all 9 rules, and 755 unit tests, 12 Postgres integration tests and the
  end-to-end tests run on every push.

<p align="center"><img src=".github/readme/landing-hero.jpg" alt="The tmrw landing page: From promises to action. A shopkeeper at Chashni Sweets with tmrw's assistant, and cards for a ₹48,000 promise, a ₹25,000 payment received and the next action" width="860"></p>

**The business promise agent. See the short day before it arrives.**

**Watch the demo (3 min):** https://youtu.be/rQsfO78hxKc - **Try it:** https://tmrw-inferathon.vercel.app

**Why this isn't another khata bot:** a WhatsApp bot or a khata app stops at "entry saved". tmrw asks what each
message does to the shop's month:

- **Every message is weighed against the month.** "Doodh ka bill 62k ho gaya, guruvar tak bhej dena" isn't just a
  bill: tmrw shows that Thu 10 Dec goes from ₹7,000 short to ₹9,000 short.
- **Every promise is remembered and checked.** "48,000 kal pakka" is kept apart from what is owed and what was paid,
  and checked against the UPI records every day. A promise that didn't arrive is flagged, not forgotten.
- **When the month breaks, it plans the way out:** remind a customer, ask a supplier for a few days, move a bill,
  ranked and explained. Nothing moves until the owner taps.
- **It's measured, not just demoed.** On 41 messages with known right answers, it was fully right on 37 and never
  went ahead wrongly; plain Gemini was fully right on 28 and went ahead wrongly 5 times, and Gemini doing the SIE
  models' jobs inside the same agent on 27 ([how accurate it is](#how-accurate-it-is-sie-versus-plain-gemini)).

**SIE does the reading.** Ten Superlinked SIE models hear the voice notes, read the bill photos, put Hinglish into
English, sort each message, pick out its details, match a vague promise to the right order, and check every
outgoing message. Without SIE, tmrw can't read a voice note, a photo or a Hinglish text, and sends nothing, because
the guard model must clear every message. Code then works out every amount and day
([how tmrw uses SIE](#how-tmrw-uses-superlinked-sie)).

## In one minute

Indian shops run on promises: "48,000 kal pakka de denge" (you'll have the 48,000 tomorrow, for sure), "agle bill
mein adjust kar denge" (we'll take it off the next bill), "15 tareek ko payment" (payment on the 15th). They arrive
as WhatsApp texts, voice notes and paper bills, in Hindi and Hinglish, and most are forgotten until the day the rent
and the milk bill land together and there isn't enough money.

tmrw is an agent that reads those messages for the shop owner. It works out what each one means for her month,
remembers every promise and checks whether it was kept, warns her days ahead when a day will be short, and suggests
the safest way out. It never moves money or messages anyone on its own: every amount is worked out by code, and
every action waits for her OK.

Here it reads the milk supplier's Hinglish message ("the milk bill is now 62k, send it by Thursday"). Each numbered
step is one small model on Superlinked SIE, or a check by plain code, with its time and cost:

<p align="center"><img src=".github/readme/inbox-agent.png" alt="tmrw reading a Hinglish message from the dairy: checks passed, ₹62,000 on Thu 10 Dec, the day goes from ₹7,000 short to ₹9,000 short, and the agent's six steps with their SIE models" width="520"></p>

Built for **Infer-a-thon** (Geek Room and Superlinked), Track 1: Agentic Businesses in India.

- [Try it](#try-it)
- [What tmrw does](#what-tmrw-does)
- [The Track 1 brief, point by point](#the-track-1-brief-point-by-point)
- [What already exists](#what-already-exists)
- [How the agent works](#how-the-agent-works)
- [How tmrw uses Superlinked SIE](#how-tmrw-uses-superlinked-sie)
- [How accurate it is](#how-accurate-it-is-sie-versus-plain-gemini)
- [Safety](#safety-nothing-moves-on-its-own)
- [Words used here](#words-used-here)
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

1. **`/inbox`**: pick a sample or type a message as one of the shop's contacts. Try the dairy's "Lakshmi ji doodh ka
   bill 62k ho gaya hai, guruvar tak bhej dena", Neha's WhatsApp order, the Hindi voice note or a bill photo. Watch
   each step, then Keep or Discard.
2. **`/promises`**: everything owed, every promise about it and its history, and what was paid.
3. **`/recovery`**: when a promise breaks, the ways out the agent found, which it recommends and why.
4. **`/ask`**: ask about the money in your own words ("Can I buy the second bhatti on the 19th?"), or hold the
   **Bolo** button and speak in Hindi or Hinglish; the answer is read back aloud. Speaking never moves money.
5. **Import a whole chat**: on `/inbox`, upload a WhatsApp "Export chat" `.txt` (Android or iPhone). Business
   messages become reviewable proposals; re-importing the same file adds nothing.
6. **`/search`**: ask in any language ("ghee wale ne rate ke baare mein kya bola tha?") and read the kept or
   imported messages that answer it, with their sender and day.
7. **`/demo`**: the guided story, a **Next day** button that moves your copy's clock forward and runs the agent's
   daily check, and **Reset**.

Real WhatsApp works too, through Twilio's WhatsApp trial number, for phones added to our Twilio trial (the
`/inbox` panel shows the number and the steps), and is shown in the demo video. tmrw reads the text messages that
arrive; it doesn't write back on the trial number, which sends only Twilio's own templates. Photos and voice notes sent
to the trial number can't be fetched (Twilio refuses our account their files, error 20003), so forward those on
`/inbox` instead.

## What tmrw does

### 1. It reads what people actually send

Texts, voice notes, bill photos and payment screenshots, in Hindi, Hinglish or English, without anyone retyping them.

- **The inbox agent** (`/inbox`, [`lib/inbox`](lib/inbox/README.md)). SIE models turn a voice note or photo into
  text, put Hinglish into plain English, decide what the message is about and pick out its details. Code then checks
  every amount and day against the message itself and the shop's own records, and proposes one change to the month,
  with what it does to the short day. Nothing changes until the owner keeps it.
- **Real WhatsApp** ([`lib/whatsapp`](lib/whatsapp/README.md)). Messages sent to the shop's WhatsApp number go
  straight to the agent, through Twilio (or Meta's Cloud API). Only a phone linked with a code from the owner's own
  screen is read, every call is checked against the provider's signature, and phone numbers are never stored. tmrw
  builds a short reply, read by the guard model first, but neither trial number lets a demo send free text: Meta
  paused our unverified app on 7 Dec, and Twilio's trial sends only its own templates. So the reading shows on `/inbox`.
- **Share from WhatsApp** (Android, with tmrw installed): share a message, photo or voice note straight to `/inbox`.
- **Read a whole chat** (on `/inbox`, [`lib/chatimport`](lib/chatimport/index.ts)). Upload a WhatsApp "Export chat"
  file (Android or iPhone). Code splits it and skips small talk; the agent reads the messages about money, and each
  becomes a proposal to Keep or Discard, with "kal" read from the day it was sent. Importing the same file again adds
  nothing, and imported messages can be searched.
- **Search old messages** (`/search`, [`lib/search/messages.ts`](lib/search/messages.ts)). Ask in any language and
  see the kept or imported messages that answer it, best first, marked Strong, Close or Weak.
- **WhatsApp orders become real orders.** "Saturday ko 2 kg kaju katli aur 3 kg motichoor ladoo chahiye" is priced by
  code from the shop's price list (2 kg of a 500 g box is 4 boxes: ₹2,600, plus ₹1,680 of ladoo) and, once kept,
  saved as an unpaid order. An item not on the list, or 2.3 kg of a 500 g box, becomes a question.
- **Money off the next bill.** "10 litre doodh kharab tha, agle bill mein ₹4,000 adjust kar denge" is recorded but not
  counted. When the dairy's next bill arrives, code checks it really shows the ₹4,000 off.

### 2. It remembers every promise and checks it

- **Owed, promised and paid, kept apart** ([`lib/promises`](lib/promises/index.ts)). Shubh Vivah owes ₹48,000; they
  promise ₹30,000 on Friday; ₹25,000 arrives: ₹23,000 is still owed. A promise never changes what is owed, each
  promise keeps its history ("kal" became "Monday"), and two promises for one order are counted once.
- **Which order a vague promise is about.** "Woh shaadi wala order Monday ko clear kar dunga" (I'll clear the wedding
  order on Monday) names no amount and no order number. SIE's reranker scores each of the customer's unpaid orders
  against it, and code links one only if it clearly wins; otherwise the agent asks which order.
- **A suggested day for vague words.** "Mahine ke end tak" (by the month end) isn't a day, so nothing is counted, but
  the agent's question suggests one: "When will Shubh Vivah Caterers pay? Thu 31 Dec?"
- **The agent checks on its own** ([`lib/monitor`](lib/monitor/index.ts)). Every day, and whenever a message or
  payment arrives, it checks each open promise against the UPI records, without the owner opening the app. A day
  that passes with no payment makes a promise "not seen yet", never "broken": people pay in cash too.
- **An old payment screenshot is caught.** A screenshot whose UTR already paid another customer's order is a
  warning, not a payment: "don't hand over goods".
- **Short payments.** ₹27,000 paid against ₹30,000: tmrw shows the ₹3,000 gap and any reason given (damage, discount,
  TDS) and lets the owner accept it or keep chasing it. It never decides that on its own.
- **Udhaar check.** When an order comes from a customer who still owes money, the agent says so, with the amounts.

<p align="center"><img src=".github/readme/promises.png" alt="Promise Memory: Shubh Vivah Caterers promised ₹48,000 by Fri 4 Dec for order #1650 (40 kg of wedding mithai), their words, how the promise changed, and what it does to the month with and without it" width="720"></p>

### 3. It sees the short day coming and plans the way out

- **The month both ways** ([`lib/forecast/impact.ts`](lib/forecast/impact.ts)). For any promise, tmrw shows the
  month if the money comes and if it doesn't: if Shubh Vivah's ₹48,000 comes, Thu 10 Dec is covered; if not, it's
  ₹7,000 short.
- **Recovery that plans again** ([`lib/recovery`](lib/recovery)). When a promise breaks, the agent lists the ways out
  (remind, ask for part now, ask a supplier for a few more days, set money aside, a small loan as a last resort),
  drops the ones that don't cover the gap or that the Guard would block, and ranks the rest by what code can measure:
  whether any short day is left, the lowest balance, the cost. When a way out fails, it plans again.
- **What-if in Ask** ([`lib/ai/ask.ts`](lib/ai/ask.ts)). "What if Shubh Vivah pays on the 15th?": code moves that
  money in a preview of the month and reports the first short day and by how much. Nothing is saved.

<table>
  <tr>
    <td width="50%"><img src=".github/readme/month.png" alt="The month page: You may fall ₹7,000 below your cash reserve next Thu 10 Dec, with the 30-day chart showing that day in red"></td>
    <td width="50%"><img src=".github/readme/recovery.png" alt="The recovery plan: rank 1 moves the milk bill to Sat 12 Dec, reminds a customer and asks the gas agency for a few more days, leaving no short day, at no cost"></td>
  </tr>
  <tr>
    <td align="center">The short day, a week ahead</td>
    <td align="center">The ways out, ranked by facts</td>
  </tr>
</table>

### 4. It never acts on its own

- **The Margin Guard** ([`lib/guard`](lib/guard)): every action passes 9 plain-code rules, and every decision saves a
  receipt ([below](#safety-nothing-moves-on-its-own)).
- **A guard model on every outgoing message.** SIE's Qwen3Guard reads each reminder, supplier request and WhatsApp
  reply before it goes out, in Hindi and Hinglish too. Only "Safe" is sent.
- **A privacy shield** ([`lib/ai/shield.ts`](lib/ai/shield.ts)). Nothing personal reaches the writing model: SIE's PII model
  finds names, phone numbers and UPI IDs, code swaps them for placeholders and puts the real values back in the answer.
- **Simulated UPI** ([`lib/upi`](lib/upi)): a customer pays from a UPI link and the shop's month updates, but no real
  money moves, and the screen says "Simulated".

## The Track 1 brief, point by point

| The brief asks the agent to | Where tmrw does it |
|---|---|
| Use SIE | Ten SIE models for ten jobs, from reading voice notes to writing the reminders ([table](#how-tmrw-uses-superlinked-sie)) |
| Read at least three input formats and two languages | Texts, voice notes, bill photos, UPI screenshots and exported chats; Hindi, Hinglish and English |
| Pull out structured records, not paragraphs | Amounts in paise, days as dates, item codes from the price list (CS-KAJU), UTRs; each reading is a JSON record (`/api/inbox`) |
| Match messy names and references, show how sure it is, and say so when nothing matches | Senders matched to the shop's contacts ("Doodhwala bhaiya" is Doodhwala Dairy; "Kamla Devi" is never Sarla Devi); a vague promise linked to an order by SIE's reranker, with its score; an unknown sender, item or order is said plainly and asked about |
| Decide with the workflow's rules and history, and explain why | The shop's records, price list and 30-day forecast; what a customer still owes; the Margin Guard's 9 rules; the recovery planner's ranking, each with its reason on screen |
| Reply in the other person's language, with a guard model on every message, and money waiting for a person | Supplier requests in English, Hinglish or Hindi (customer reminders in Indian English); SIE's Qwen3Guard reads every outgoing message; every action that moves money or contacts someone waits for the owner |
| Produce structured JSON with the messages it sends | Every reading is JSON with every step; every outgoing message sits in the outbox with its Guard receipt (all 9 rules and the guard model's verdict) |

| The demo must show | In tmrw | In the [demo video](https://youtu.be/rQsfO78hxKc) |
|---|---|---|
| Five cases, three formats, two languages | The `/inbox` samples: Hinglish texts, a Hindi voice note, a Hindi text, bill photos, payment screenshots | [0:33](https://youtu.be/rQsfO78hxKc?t=33) a Hinglish text; [1:00](https://youtu.be/rQsfO78hxKc?t=60) a Hindi voice note; [1:09](https://youtu.be/rQsfO78hxKc?t=69) a bill photo; [1:21](https://youtu.be/rQsfO78hxKc?t=81) a payment screenshot; [1:33](https://youtu.be/rQsfO78hxKc?t=93) real WhatsApp messages |
| One messy reference matched | "Woh shaadi wala order Monday ko clear kar dunga" linked to the right order | [1:09](https://youtu.be/rQsfO78hxKc?t=69) a parchi from Ramesh, who isn't in the contacts, matched to the dairy |
| One unclear case where the agent asks | 2.3 kg of a 500 g box; a promise with no day; a message that could fit two orders | [1:00](https://youtu.be/rQsfO78hxKc?t=60) the Hindi voice note: not sure what it heard, so it asks |
| One case held back by a rule | A reminder over ₹10,000 waits for the owner (rule 8, receipt below); a reminder for a paid order is blocked (rule 1); a fake payment screenshot is caught | [1:21](https://youtu.be/rQsfO78hxKc?t=81) a payment not in the UPI records: don't hand over the goods; [2:06](https://youtu.be/rQsfO78hxKc?t=126) a reminder over ₹10,000 waits for the owner; [2:27](https://youtu.be/rQsfO78hxKc?t=147) a repeat reminder for a paid order, blocked |
| The final output and messages | The kept change on the month, the simulated outbox, and the receipts | [0:57](https://youtu.be/rQsfO78hxKc?t=57) the reading as JSON; [2:21](https://youtu.be/rQsfO78hxKc?t=141) the customer pays (simulated UPI); [2:27](https://youtu.be/rQsfO78hxKc?t=147) the receipt with all 9 rules; [2:39](https://youtu.be/rQsfO78hxKc?t=159) Thursday covered |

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

## How the agent works

One agent, with plain code around it: no multi-agent framework, and AI never calculates money. Where the steps repeat
(reading a message), it's a fixed workflow: models read and sort, code decides. Where the question is open ("can I
afford the second bhatti?"), Ask uses tools that return numbers worked out by code.

| Step | What it does | Where |
|---|---|---|
| **Observe** | Reads WhatsApp messages, voice notes and bill photos with SIE models | [`lib/inbox/pipeline.ts`](lib/inbox/pipeline.ts) |
| **Remember** | Keeps what is owed, promised and paid, with each promise's history and the messages that prove it | [`lib/promises`](lib/promises/index.ts) |
| **Investigate** | Finds which order a vague message is about, and the earlier messages behind it (SIE reranker and embeddings) | [`lib/inbox/link.ts`](lib/inbox/link.ts), [`lib/sie/evidence.ts`](lib/sie/evidence.ts) |
| **Verify** | Checks each promise against the UPI records every day; when it can't tell, it asks | [`lib/monitor`](lib/monitor/index.ts) |
| **Predict** | Shows the month with and without each promise, from one forecast | [`lib/forecast`](lib/forecast) |
| **Plan** | Compares the safe ways out by facts, and explains the pick in plain words | [`lib/recovery`](lib/recovery) |
| **Act safely** | Only through the Margin Guard and the guard model, with the owner's OK | [`lib/guard`](lib/guard), [`lib/sie/outgoing.ts`](lib/sie/outgoing.ts) |
| **Adapt** | Watches for the result, and plans again when a way out fails | [`lib/recovery/replan.ts`](lib/recovery/replan.ts) |

**Who decides what.** Thinking is automatic: reading and sorting messages, searching earlier ones, marking a
promise kept when its payment is in the UPI records (or "not seen yet" when its day passes), redoing the forecast,
ranking the ways out. Recording money the UPI records don't show (cash, on `/promises`), confirming a promise was
not paid, accepting less than was owed, and contacting anyone are not: those wait for the owner, and anything
that moves money or contacts someone goes through the Guard.

## How tmrw uses Superlinked SIE

[SIE](https://superlinked.com/docs/quickstart) (the Superlinked Inference Engine) runs small open models behind one
API. tmrw uses **ten SIE models for ten jobs**, through SIE's `extract`, `chatCompletions`, `score` and `encode`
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
| Find earlier messages | `Qwen/Qwen3-Embedding-0.6B` | `encode` | `embed`, [`lib/sie/evidence.ts`](lib/sie/evidence.ts) | Promises and orders the owner kept are saved as vectors; a later message finds the earlier ones from the same customer that back it up, and `/search` finds them by meaning. |
| Keep personal details from the writing model | `superlinked/pii-redact` | `extract` | `findPersonal`, [`lib/ai/shield.ts`](lib/ai/shield.ts) | Before a reminder draft, an explanation or an Ask question goes to the writing model (below), it finds names (Hindi names too), phone numbers and UPI IDs; code swaps them for placeholders and puts them back in the answer. |
| Write and answer | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | `chatCompletions` (through the AI SDK) | [`lib/ai/model.ts`](lib/ai/model.ts) | Answers Ask questions by calling tools that return numbers worked out by code, drafts reminders and supplier requests, and words one-line explanations; code checks every draft. If it's slow or busy, Gemini answers instead. Its "thinking" is off: it only words numbers code already worked out. |
| Check every message before it goes out | `Qwen/Qwen3Guard-Gen-4B` | `chatCompletions` | `guard`, [`lib/sie/outgoing.ts`](lib/sie/outgoing.ts), run by the Guard's executor | Every reminder to a customer, request to a supplier and WhatsApp reply is read as the shop's outgoing message, in Hindi and Hinglish too. Only "Safe" goes out: a threat, an insult or someone else's phone number is held back, a flagged AI draft gives way to the plain template, and a guard that can't answer means nothing is sent. The verdict is on the receipt. |

Only [`lib/sie`](lib/sie/README.md) imports the SIE SDK (`@superlinked/sie-sdk`); ESLint enforces it. The models,
the sorting question and every threshold live in one file, [`lib/inbox/rules.ts`](lib/inbox/rules.ts). The inbox
agent is built the way the [SIE cookbook](https://github.com/superlinked/cookbook)'s message recipe
(`turn_messages_into_actions`) is built: a workflow where models read and sort and code decides. What's ours: Hindi
and Hinglish, the shop's money forecast, orders and credit, and the Margin Guard.

**One message, end to end** (the picture at the top). From Doodhwala Dairy: "Lakshmi ji doodh ka bill 62k ho gaya
hai, guruvar tak bhej dena". Qwen writes it in English; GLiNER2.5-Decide sorts it as a supplier's bill (90%);
gliner2 picks out "Rs 62,000" and "Thursday". Code reads 62k as ₹62,000 and guruvar as Thu 10 Dec from the message
itself, finds the milk payment planned for that day at ₹60,000, and shows the effect: "Thu 10 Dec: ₹7,000 short
becomes ₹9,000 short". The owner taps Keep or Discard.

**What it costs.** 1 SIE credit is $0.00001. A Hinglish text takes about 2 to 3 seconds and 20 credits; a 5-second
Hindi voice note about 41 credits; a bill photo about 35 credits for the OCR, then the same steps; a guard check
about 3. The first call after a quiet spell can take a few minutes while a model wakes up.

**Set up.** Put `SIE_API_KEY` in `.env` (create it at console.superlinked.com, in the US region). Without it the
inbox says it isn't set up, and everything else works. The unit tests use recorded SIE replies, so they never call
SIE or spend credit.

### How accurate it is: SIE versus plain Gemini

`npm run accuracy` scores three readers on messages with known right answers ([`evals/inbox`](evals/inbox/README.md)),
on the 41-message practice set (27 Hinglish, 5 Hindi, 9 English; 36 texts, 4 photos, 1 voice note):

- **tmrw:** the SIE models plus our code checks. Re-run on the final code on Wed 9 Dec 2026.
- **Gemini in our agent:** exactly the same agent code and checks, with Gemini (`gemini-3.5-flash-lite`) doing each
  SIE model's job: listening, reading the photo, the English, the sorting, the details and the order match. Run on
  Wed 9 Dec 2026. It shows what the SIE models add on their own.
- **Plain Gemini:** one ordinary Gemini prompt with the same shop records and answer rules, the way most "AI reads
  your messages" tools are built. Run on Mon 7 Dec 2026.

| | tmrw (SIE models + code checks) | Gemini in our agent (same code checks) | Plain Gemini |
|---|---|---|---|
| **Fully right** | **37 of 41 (90%)** | **27 of 41 (66%)** | **28 of 41 (68%)** |
| Right kind of message | 39 of 40 (98%) | 27 of 40 (68%) | 36 of 40 (90%) |
| Right outcome (go ahead, ask, already there, nothing to do) | 39 of 41 (95%) | 30 of 41 (73%) | 29 of 41 (71%) |
| Right amount | 30 of 30 (100%) | 20 of 30 (67%) | 28 of 31 (90%) |
| Right day | 20 of 21 (95%) | 13 of 21 (62%) | 20 of 22 (91%) |
| **Went ahead and was wrong** (lower is better) | **0** | **2** | **5** |
| Asked when it didn't need to | 2 | 8 | 1 |
| No answer (an error) | 0 | 0 | 2 |
| Photos fully right | 4 of 4 | 2 of 4 | 0 of 4 |
| Time per message (median) | 1.7 s | (spaced out for Gemini's free limits) | 1.5 s |
| Cost of the whole set | 873 SIE credits ($0.0087) | Gemini's free tier | 1,73,336 tokens |

**What the columns say.** Our code checks alone make Gemini safer (it went ahead wrongly 2 times instead of 5) but
not more right: inside our agent, Gemini sorted fewer messages correctly (27 of 40, against 39 of 40 with SIE) and
asked 8 times when it didn't need to. The SIE models are what make the agent right: 37 instead of 27, and 0 wrong
go-aheads instead of 2. One caveat in SIE's favour: the agent's thresholds were tuned for the SIE models.
"Went ahead and was wrong" is the number that matters for a shop: an answer that didn't ask and got something
wrong, such as a wrong amount reaching the month or an unpaid order treated as paid. Every message and every answer
is in [`evals/inbox/results/practice.md`](evals/inbox/results/practice.md); all three columns rescore exactly from the
saved answers (`npm run accuracy -- --rescore`).

tmrw's four misses all ended in a question, never in a wrong change: it asked about the Hindi voice note's
"बासठ हज़ार" (₹62,000) when it needn't have, asked about a day off where there was nothing to do, called "the bill will
be a bit more, details tomorrow" a price change (it still asked), and suggested the wrong day for an order it had
rightly stopped to ask about. On Thu 3 Dec, on the first 40 messages, it was 38 of 40 (plain Gemini 32 of 40); before
any fixes, 28 of 40 ([`evals/inbox`](evals/inbox/README.md) has that history).

Read these numbers honestly: the agent was tuned on this practice set, so they show what it can do, not how it does
on messages it has never seen.

## Safety: nothing moves on its own

- **Propose, decide, execute.** Agents and the owner's taps create proposals. The **Margin Guard**
  ([`lib/guard`](lib/guard)), plain TypeScript with no AI, checks each one against 9 rules: never remind about a paid
  order; only remind customers who agreed to be contacted, and never more than twice in 48 hours; hold back on orders
  under risk review; never do the same action twice; never leave a day in the 30-day forecast below the owner's
  minimum; cap set-asides at 30% of a day's sales; ask the owner for loans, moved payments, refunds and anything over
  ₹10,000; and stop many small actions adding up to more than ₹50,000 in a week. Only the Guard's executor carries an
  action out, and every decision saves a receipt with all 9 rules and why.
- **A guard model reads every message before it goes out** (SIE's Qwen3Guard, above): reminders, supplier requests
  and WhatsApp replies. Only "Safe" is sent; anything else, or a guard that can't answer, holds the message back and
  the receipt says why.
- **AI never calculates or moves money.** Every amount, day and forecast comes from code. AI reads, sorts, drafts
  and explains; a draft with a number that wasn't in its input, an exclamation mark or a banned word is replaced by a
  template. If an AI call fails, the app still works and shows the calculated numbers.
- **Doubt becomes a question.** A low-confidence sort, two possible amounts, an order not on the price list, a vague
  promise that could fit two orders: the agent asks instead of guessing.
- **Simulated means labelled.** Money only moves through a simulated UPI gateway, to UPI IDs ending in `@sim`, and
  every simulated thing says "Simulated" on screen.
- **Personal details stay out of the writing model** (the privacy shield). Customer text goes into prompts as data, never as
  instructions; a message that gives orders to the agent ("ignore all previous instructions") is flagged, never
  followed.

A receipt: a ₹48,000 reminder passes the first five rules but is over ₹10,000, so it waits for the owner's OK.

<p align="center"><img src=".github/readme/receipt.png" alt="A Margin Guard receipt for a ₹48,000 reminder to Shubh Vivah Caterers: rules 1 to 5 pass, rule 8 (owner approval) fails, so it needs the owner's OK" width="640"></p>

## Words used here

| Word | Meaning |
|---|---|
| Khata | The notebook a shop keeps for customers who buy now and pay later |
| Udhaar | Buying on credit: taking the goods now, paying later |
| Parchi | A small handwritten slip, often a supplier's bill |
| UPI | India's instant bank-to-bank payments (GPay, PhonePe, Paytm) |
| UTR | The 12-digit reference every UPI payment gets: proof that it happened |
| Short day | A day when the bills due are more than the money ready, after keeping the owner's minimum balance |
| SIE | Superlinked's Inference Engine: many small specialist AI models behind one API |
| Reranker | A model that scores how well each option (an order) fits a question (a message) |
| Embedding | A list of numbers that captures what a text means, so texts can be compared by meaning |
| Guard model | A model that reads a message and says whether it's safe to send |
| Margin Guard | tmrw's own rule checker: plain code, no AI, that every action passes through |

## Known limits

- **WhatsApp replies.** Incoming WhatsApp messages are read live; replies wait for a verified WhatsApp sender
  (Meta paused our unverified app, and Twilio's trial number sends only its own templates).
- **Accuracy on unseen messages.** The 37 of 41 is on messages the agent was tuned on.
- **WhatsApp photos and voice notes.** On the Twilio trial number only text is read: Twilio won't hand our account the
  files (error 20003). And SIE's Whisper can't decode WhatsApp's own voice-note file (`.ogg`/`.opus`) yet: forward a
  voice note as m4a, mp3 or wav. A real Hindi voice note, recorded on a phone and uploaded as m4a, reads end to end
  (11 Dec).
- **An order with no items from the price list** ("1.5 lakh ka order") is kept as a note with the customer's own
  figure and an advance to check, not priced, until the owner says what's in it.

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
| `SIE_CHAT_MODEL` | The SIE model that writes and answers (default `deepseek-ai/DeepSeek-V4.1-Flash-1017`; `off` for Gemini only) |
| `AI_MODEL`, `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini: the backup writer, and the accuracy test's baseline (default `gemini-3.5-flash-lite`) |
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
  (SIE's DeepSeek first, Google Gemini as backup), Superlinked SIE, Vitest and Playwright.
- **Tests:** 738 unit and scenario tests next to the code ([`tests/scenarios`](tests/scenarios)), plus 12 database
  concurrency tests in [`tests/db`](tests/db) that run against a disposable Postgres: CI sets `TEST_DATABASE_URL`
  identical to `DATABASE_URL`, so they run there; locally they skip unless both URLs point at the same disposable
  database. SIE is replaced by recorded replies, so tests never
  spend credit. End-to-end tests ([`tests/e2e`](tests/e2e)) check every page, a customer paying by simulated UPI,
  the supplier-ask draft, Bolo, chat import and search, and a new shop's setup.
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
| [`lib/sie`](lib/sie/README.md) | The only door to Superlinked SIE: the models, the evidence store and the guard on outgoing messages |
| [`lib/promises`](lib/promises/index.ts) | Owed, promised and paid, with history |
| [`lib/monitor`](lib/monitor/index.ts) | The daily and instant checks, with leases |
| [`lib/forecast`](lib/forecast) | The 30-day forecast, the month page and the impact chain |
| [`lib/recovery`](lib/recovery) | Reminders, the recovery planner, supplier requests and planning again |
| [`lib/guard`](lib/guard) | The Margin Guard: 9 rules, receipts, the executor |
| [`lib/ai`](lib/ai) | The writing model: Ask, drafted reminders, explanations, the privacy shield |
| [`lib/upi`](lib/upi) | The simulated UPI gateway and signed callbacks |
| [`lib/whatsapp`](lib/whatsapp/README.md) | Real WhatsApp: the signed webhook, phone links, media downloads, replies to the linked phone |
| [`lib/chatimport`](lib/chatimport) | WhatsApp export-chat import: parsing, durable dedupe, bounded reading |
| [`lib/search`](lib/search) | Searching kept and imported messages: embeddings, reranking, keyword fallback |
| [`lib/bolo`](lib/bolo) | The voice button's backend: transcription limits and read-only answers |
| [`evals/inbox`](evals/inbox/README.md) | The accuracy test, its message sets and results |

## Licence

MIT. See [LICENSE](LICENSE).

Superlinked has permission to republish this project as an example.
