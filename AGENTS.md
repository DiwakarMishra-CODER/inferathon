# AGENTS.md: tmrw

Rules for every AI coding agent working in this repo (Claude Code, Codex, Cursor, Gemini, Copilot or any other).
Read the whole file before your first change. If a request conflicts with this file, stop and ask before acting.

The product is **tmrw**.

**What's left to build: section 11.** Anyone on the team can pick up any item there.

**Hackathon:** Infer-a-thon, the agentic AI hackathon by Geek Room and Superlinked. We enter **Track 1: Agentic
Businesses in India**. Repo: `github.com/DiwakarMishra-CODER/inferathon` (MIT). **Goal: win the track, not just
take part.**

- **Dates:** began 30 Nov 2026. Full problem briefs, requirements and scoring come out **Sat 5 Dec**. Building
  1-7 Dec. Mentoring and evaluation **Sat 12 Dec**. Top 5 per track announced 14-15 Dec. Final presentations and
  winners **Sun 20 Dec**. The submission deadline isn't published yet: ask in the event's WhatsApp group. Until
  the organisers say otherwise, plan as if building ends **Mon 7 Dec**, the last day of the building phase.
- **What Track 1 asks for:** agents that handle real Indian business workflows, such as relationship-driven deals,
  credit terms, WhatsApp and phone follow-ups, multilingual documents and work that is still done by hand.
- **Sponsor tool: Superlinked SIE** (Superlinked Inference Engine), a set of small specialised models behind one
  API: reading documents (OCR), pulling out fields, sorting into labels, yes/no decisions, reranking, translation,
  speech to text, safety checks and PII redaction. TypeScript SDK `@superlinked/sie-sdk`, key `SIE_API_KEY`
  (create it in the US region; EU keys can't run models yet). Hindi support is not confirmed: test before relying
  on it.
- **Mocks are allowed.** "This is an AI hackathon, not an integration sprint." Use mock UPI payments and sample
  data; no live business systems.
- **The PayPal hackathon is over.** Money now moves through a simulated UPI gateway (`lib/upi`) in rupees. Nothing in
  the app uses PayPal any more; never build anything new on it.

---

## 0. How we get judged, and how we win

**The official problem statement (Track 1, read on Mon 7 Dec)** asks for an agent that turns what comes in over
WhatsApp, phone and paper, in mixed languages, into a finished transaction or one ready for a person to approve. The
agent must: use SIE; read at least three input formats and two languages; pull out typed fields; match messy names
and references to the right entry, show its confidence, and say so when nothing matches; decide with the workflow's
rules and history and explain why; reply in the other person's language, with **a guard model checking every message
before it goes out** and anything that commits money waiting for a person; produce structured JSON with the messages
it sends. The demo must show five cases across three formats and two languages, one messy reference matched, one
unclear case where the agent asks, one case held back by a rule, and the final output and messages. The README must
start with four lines (Workflow, Input, Action, Proof), name the closest existing product and what the agent does that
it doesn't, and carry the line "Superlinked has permission to republish this project as an example." Repo public,
MIT or Apache 2.0. **Submission deadline: Mon 7 Dec, midnight IST**, editable until then
(spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked). No point weights were published.

**The event page says:** focus on the agent (its capabilities, reasoning and ability to solve the problem); build
beyond basic LLM wrappers; use SIE meaningfully; originality matters; build something that works, not a set of
prompts.

**Geek Room's previous hackathon** (Bifrost, a different sponsor) scored: sponsor use case 25, sponsor integration
depth 25 (custom extensions scored highest), originality 15 (common ideas scored lower), problem fit 5, real
working code 10, engineering 10 (tests, CI **and Docker**), README 5, steady commits during the event 5.
Penalties: a real API key committed (-5), a repo started before the event (-3). Scored 0: no repo, a private or
deleted repo. Our team's entry there (StillMark) lost 4 of 10 engineering points for having no Docker setup,
despite strong tests and CI.

**So every piece of work must serve these rules:**

1. **The agent is the product.** Judges score what the agent can do. Show its work on screen: what it read, which
   SIE model did what, what it decided and why, and what the Guard said. A judge should watch it handle a messy
   Hindi or Hinglish input end to end.
2. **SIE does real jobs, at least three**, each visible in the agent's trace and explained in the README. Never a
   single embeddings call.
3. **Originality: improve on the PayPal-era tmrw, not a reskin.** Every feature says what is new this week (in
   the commit message and the README's "What tmrw does" list).
4. **Proof, not claims.** Keep a labelled test set of shop messages and bills; report how accurate the agent is
   (SIE versus a plain LLM) in the README.
5. **Engineering = tests + CI + Docker.** `docker compose up` must start the app and database with the demo shop
   loaded. CI runs `npm run check`, the build, the end-to-end test, a Docker build and a secret scan.
6. **Steady, small commits every day**, never one big upload. Commit only when your human asks (section 1).
7. **No keys in the repo, ever** (keys live in `.env`, which is gitignored). **The repo must be public** before
   submission.
8. **README:** setup steps, how SIE is used, what's new since tmrw, and the accuracy numbers.
9. **A working hosted build** that judges can try with their own message or bill photo.

---

## 1. Start of every session

1. **Explain in plain English.** The project owner is new to team repos and to fintech. Be concrete, no jargon,
   and say honestly when an idea or sponsor tool is forced.
2. **Check versions before writing code.** Read `package.json` and use the docs for the installed major version.
   Next.js, Tailwind, Prisma, the AI SDK and AG Grid have all shipped breaking major versions recently.
   Do not write their APIs from memory.
3. **Anyone can commit.** Any team member, or their agent when its human asks, may `git add` and `git commit`. Run
   `npm run check` first and commit only if it passes. Push only when your human asks: pushing to `main` runs CI
   and deploys the live site on Vercel (section 8).
   Never force-push, rebase or reset history that is already pushed.

---

## 2. Product brief

### What tmrw is

**"See the short day before it arrives."** A small Indian shop's money month, on one page, kept up to date by an
agent.

A shop's money month is scattered across WhatsApp (suppliers, staff and customers asking for or promising money),
voice notes, paper bills, the khata (credit book), auto-debits set once and forgotten, a UPI app where sales trickle
in, and the owner's head. Two big payments can land on the same day and nobody notices until that day. tmrw reads
all of it, puts it on one page that actually helps, and steers the owner past the short day. **It is not a typical
dashboard.**

The guiding picture is a hand-drawn monthly planner with four parts:

- **Must pay:** rent, staff, suppliers (often on credit), GST, EMIs, auto-debits (labelled "Auto-debit").
- **Coming in:** expected sales by day, and money people owe (caterers on credit, khata households).
- **Want to do:** growth goals (a second bhatti, a food-fair stall), fitted in only after every must-pay is safe.
- **Focus line:** one line for the month, for example "Second bhatti before the wedding rush peaks".

### How it works: Spot, Plan, Steer

- **Spot.** Read the shop's history (UPI payments, bank statements, bills) and sort every payment into money in,
  supplier payments and regular bills. Detect auto-debits and flag clashes (the milk bill landing with rent).
- **Plan.** Draft the month page. The owner can always edit it, and tmrw learns from the edits.
- **Steer.** Guide the owner past short days. Never move money automatically; every payment needs the owner's tap.
  Remind customers who owe (only with their consent, never twice in 48 hours), ask a supplier for a few more days,
  suggest setting money aside, and offer a small loan as a last resort (simulated).

Setup asks only three questions: the least balance to keep, which payments are must-pay versus optional, and any
big plan this month. Everything else comes from history.

### Main features

1. **Month page.** The four parts above, 30 days ahead (`FORECAST_DAYS` in `lib/forecast/engine.ts`; change the
   tests with it).
2. **Today panel** (what the owner checks each morning): safe to spend now; the biggest day ahead and how ready it
   is ("₹88,000 of ₹95,000 ready"); who owes me, with one-tap Remind; goal progress ("₹32,000 of ₹1,20,000").
3. **The inbox agent** (new for Infer-a-thon; `/inbox`, `lib/inbox`, README there). The owner forwards a WhatsApp
   message, a voice note or a bill photo, in Hindi, Hinglish or English. SIE models read it (Whisper, LightOnOCR),
   put it in plain English (Qwen), sort it (GLiNER2.5-Decide) and pick out the details (gliner2); code matches the
   sender, reads every amount and day itself, and works out what it changes in the month ("Thu 10 Dec: ₹7,000 short
   becomes ₹9,000 short"). Every step is shown with its model, time and cost. Doubt becomes a question, never a
   guess. The proposal waits, dashed on Overview, until the owner taps Keep (re-checked, applied, audited) or
   Discard. A kept change records a fact and moves no money, so it doesn't go to the Guard; anything that moves
   money still does. Bill photos: the bill's own total line, checked to add up, the "due by" line for the day.
   Payment screenshots: paid to the shop's own UPI ID, and the UTR found in the UPI records, or a warning not to hand
   over goods. A kept promise is named on Overview ("Counting on a promise"). Accuracy: `npm run accuracy` runs the agent and
   plain Gemini on messages with known right answers and scores both (`evals/inbox`, README there): 41 practice
   messages, and a hidden set written by someone who didn't build the agent, scored once.
4. **Requests inbox.** Staff and suppliers' requests (in their own words) are grouped ("3 requests about the
   kadhai"), then code checks money and timing. The owner taps Add and it goes into Want to do.
5. **Bring money back** (part of Steer). tmrw finds money the shop is owed but hasn't received: overdue invoices
   (Shubh Vivah Caterers' ₹48,000), khata balances, failed payments. It drafts a reminder with a fresh UPI payment
   link (simulated), only if the customer agreed to be contacted. If the order is already paid, the reminder is
   blocked. When the customer pays, the month page updates. Risky orders (a brand-new buyer with a big order,
   repeated failed attempts) are held and not counted as money coming in.
6. **Already built:** Margin Guard and receipts, reminders, set-aside, move a payment, gap loan (simulated), risk
   holds, the forecast and the month page, Indian bank-statement import.

### Demo story

| What | Detail |
|---|---|
| Shop | **Chashni Sweets**, a mithai shop in Jaipur: counter sales by UPI QR and cash, phone and WhatsApp orders paid by UPI, wedding caterers on credit |
| People | Lakshmi, the owner, minds the money. Mohan, the head halwai, minds the kitchen. Raju works the counter |
| Milk supplier | Doodhwala Dairy, about ₹60,000 every 10 days (10, 20, 30 Dec); found from history, not confirmed |
| Ghee and sugar | Ghee Shakkar Traders, ₹42,000 on the 18th, on 30-day credit (up from ₹39,000) |
| Customer who owes | Shubh Vivah Caterers, a wedding caterer; owes ₹48,000 for 40 kg of mithai, due Tue 1 Dec (overdue), and ₹12,000 for 10 gift boxes for an engagement, due Mon 14 Dec |
| Khata | Twelve households, ₹5,350 in all, settling on Thu 31 Dec |
| Bills | Staff pay ₹90,000 on the 7th - rent ₹35,000 on the 10th - gas cylinders ₹9,000 every Saturday - electricity ₹9,000 (auto-debit) on the 5th - bhatti loan EMI ₹6,500 (auto-debit) on the 15th - GST ₹14,000 on the 20th - UPI soundbox ₹499 (auto-debit) on the 13th |
| Short day | Thu 10 Dec: rent + milk = ₹95,000 due, three days after staff pay; ₹88,000 ready above the ₹50,000 minimum, so ₹7,000 short |
| Fixes | Remind Shubh Vivah (fully covers it), move the milk bill to Sat 12 Dec, or a ₹7,000 loan at a 2% fee (₹7,140 back on Sat 12 Dec) |
| December | Must pay ₹4,12,999; about ₹7.57 lakh coming in; about ₹3.44 lakh left for plans. Sales about ₹19,500 a day on weekdays, ₹31,000 at weekends |

Today in the demo is Thu 3 Dec 2026. The seed (`lib/demo/seed.ts`) tells this story; `DEMO.md` has every number.
Names carry meaning (suppliers say what they sell); no real brands for suppliers or customers. UPI IDs end in
`@sim` so they can never be a real person's.

### Demo clock, per-visitor copies and reset

- `DEMO_TODAY=2026-12-03` (Thu 3 Dec 2026) fixes "today" for the whole app. The shop runs on India time.
- **One copy per visitor.** Each visitor gets their own copy of Chashni Sweets. A cookie maps the browser to its own
  `storeId`, created from the seed on the first visit. Judges never see each other's actions.
- **Reset.** It restores that visitor's copy exactly and starts a new **demo run id**, so the story replays
  identically every time. It never touches other visitors' copies.
- **Payments find the right copy.** Every UPI payment request carries the visitor's `storeId`, so a payment event
  updates the right copy.
- **Demo page.** The demo guide (`/demo`) walks judges through the story steps (each marked Simulated), shows the
  demo date, and has the reset button.

---

## 3. Safety model (non-negotiable)

1. **Propose, decide, execute.** AI agents and the owner's choices create proposals. The Margin Guard decides.
   Only the Guard's executor carries out actions, and only after APPROVE, or after the owner approves an ESCALATE.
2. **No money moves without passing the Guard.** All seven action types go through it, including the ones that
   don't move money directly (reminders, holds).
3. **AI never calculates money.** All amounts, dates and forecasts come from code. AI only finds patterns, explains
   in plain words, drafts messages, and answers questions using tools that return calculated numbers.
4. **AI never moves money.** Only the Guard's executor uses the UPI gateway to pay or refund, after APPROVE
   (section 6 lists the few other non-AI callers). `lib/ai` can't import `lib/upi`; ESLint enforces it.
5. **AI failure is not app failure.** If an AI call fails, the app still works and shows the calculated numbers.
6. **Simulated means labelled.** Anything simulated says "Simulated" in the UI: seeded history, gap loans, the
   reminder outbox, moved payment dates.
7. **Simulated UPI only.** No real payment provider, bank or UPI app. Money is only ever "sent" to UPI IDs ending
   in `@sim`, which can't be a real person's.
8. **Synthetic data only.** All business data is synthetic. No real customer data. Never contact real customers or move real money.
9. **A guard model reads every outgoing message.** Reminders, supplier requests and WhatsApp replies go through
   `checkOutgoing` (`lib/sie/outgoing.ts`, SIE's `Qwen/Qwen3Guard-Gen-4B`) right before they're sent; only "Safe"
   goes out, and a guard that can't answer means nothing is sent (fails closed). A new way to send a message must
   call it too.

---

## 4. Margin Guard

Lives in `lib/guard/`. Plain TypeScript. No AI. Fully unit-tested.

### Action types

`SEND_REMINDER`, `SET_ASIDE`, `MOVE_PAYMENT`, `GAP_LOAN`, `PAY_SUPPLIER`, `REFUND`, `HOLD_ORDER`

### Rules

| # | Rule | Applies to | Fails when | On fail |
|---|------|------------|------------|---------|
| 1 | Already paid | SEND_REMINDER | The UPI records show the order paid (or the order is marked paid). Never remind or charge for a paid order. | BLOCK |
| 2 | Consent | SEND_REMINDER | The customer has not allowed contact. | BLOCK |
| 3 | Contact frequency | SEND_REMINDER | 2 reminders were already sent for this order in the last 48 hours. | BLOCK |
| 4 | Risk hold | SEND_REMINDER, REFUND | The order is under risk hold. No recovery or refund on it without the owner. | ESCALATE |
| 5 | Duplicate action | All | An action with the same idempotency key already exists. | BLOCK |
| 6 | Minimum balance | PAY_SUPPLIER, REFUND, MOVE_PAYMENT, GAP_LOAN, SET_ASIDE | After the action, some day in the 30-day forecast is below the owner's minimum balance **and** lower than it was before the action. | BLOCK |
| 7 | Set-aside cap | SET_ASIDE | The daily set-aside is more than 30% of that day's expected sales. | BLOCK |
| 8 | Owner approval | GAP_LOAN, MOVE_PAYMENT, REFUND always; any action whose amount is over ₹10,000 (a reminder about a bigger order: a big customer, so the owner sees it first) | (always triggers when it applies) | ESCALATE |
| 9 | Total spending | PAY_SUPPLIER, REFUND, GAP_LOAN | With this action, the money these actions moved or asked for in the last 7 days (approved, done, or waiting for the owner) comes to more than ₹50,000. Many small actions can't add up unnoticed. | ESCALATE |

**Action amount** (rules 8 and 9): the money the action moves or asks for. Reminder: the order total. Set-aside: the total
over all its days. Hold: the order total. Move payment: the payment's amount.

### How a decision is made

- Rules are pure functions: `(proposal, context) -> PASS | FAIL | N/A` plus a plain reason. A separate loader
  gathers the context first (database rows, forecast, the order's UPI payment status). This is what keeps rules
  unit-testable.
- A rule that cannot be checked (for example, the UPI records can't be read) FAILS. The Guard fails closed.
- Final decision: BLOCK if any failing rule says BLOCK; otherwise ESCALATE if any failing rule says ESCALATE;
  otherwise APPROVE.
- The headline reason is the lowest-numbered failing rule that produced the final decision.

### Idempotency

- Every proposal has an idempotency key: `<demo run id>:<action type>:<target id>:<sequence>`. The sequence is
  1 + the number of times this action type has already been executed on this target.
- A retried or double-submitted proposal reuses its key, so rule 5 blocks it. A genuinely new attempt (a second
  reminder) gets the next sequence number, so rule 3 judges it. In demo step 4, "Already paid" is the only BLOCK
  rule that fails.
- The demo run id changes on every reset, so the UPI gateway never returns a link or payment from an earlier run.
- The UPI gateway makes every id (payment link, payment, refund) from the action's idempotency key: same key, same
  result, so a retry can't pay twice.

### Owner approval and execution

- ESCALATE puts the proposal in the owner's approval inbox. The owner approves or rejects it.
- Owner approval clears ESCALATE rules only. Just before executing, the executor re-runs the BLOCK rules. If one
  now fails, nothing is executed and the receipt says why.
- The executor is the only code that carries out actions (UPI payments and refunds, saving a set-aside, moving a due date,
  recording a simulated loan, holding an order, sending a reminder to the simulated outbox).

### Receipts

Every decision saves a receipt. Receipts are append-only: later events (owner decision, execution result) are added,
never edited in. A receipt holds:

- the request: action type, target, amount, who proposed it (which agent, or the owner), any AI-drafted text;
- all 9 rules, each PASS, FAIL or N/A, with a plain reason;
- the final decision and the headline reason;
- every UPI id checked or created (payment request, UTR, refund, supplier payment);
- the idempotency key and timestamps (demo date and real time);
- the owner's decision and the execution result, when they happen.

---

## 5. AI rules

- Everything in section 3 applies.
- **SIE (the sponsor tool) is the inbox agent's reader.** Only `lib/sie` imports the SIE SDK; the rules that use its
  answers (models, thresholds, the sorting question, the tidy instructions) live in `lib/inbox/rules.ts`. Models read
  and sort; code decides. An amount or day an SIE model returns is used only if code finds it in the message itself.
  Test SIE live once per change, never in loops; the unit tests use recorded replies.
- **One file.** All AI setup lives in `lib/ai/model.ts`. The first choice is SIE's chat model (`SIE_CHAT_MODEL`, default
  `deepseek-ai/DeepSeek-V4.1-Flash-1017`) through SIE's OpenAI-compatible endpoint (`@ai-sdk/openai-compatible`); any
  failure there hands the same request to Gemini (`AI_MODEL`, `@ai-sdk/google`), which is also the accuracy test's
  "plain Gemini" baseline (`getGeminiLanguageModel`). Switching to OpenRouter (`@openrouter/ai-sdk-provider`) must mean
  editing only that file. No other file imports a provider package (ESLint enforces it).
- **Model.** Use a model that supports tool calling and structured output. The chosen default goes in
  `.env.example` and the README.
- **Structured output.** Agents return JSON validated with zod. Invalid output counts as a failure and uses the
  fallback.
- **Ask chat** uses tool calling. Tools are read-only and return numbers calculated by code. A tool may create a
  proposal, which then goes to the Guard like any other.
- **Deterministic screens.** The headline sentence, the money strip, receipts and every number on screen are built
  by code templates, so the demo replays identically. AI may add an explanation line underneath.
- **Drafts are checked.** AI text follows the voice rules (section 7). Code checks every draft: no exclamation
  marks, no emoji, no banned words, no amount that wasn't in the input. A failing draft falls back to a template.
- **Untrusted text.** Customer-supplied text (names, notes) goes into prompts as data, never as instructions.
- **Labels.** Name AI features by what they do ("Found from your payments", "Drafted for you"). Never "AI-powered".

---

## 6. UPI rules

- **Simulated only.** `lib/upi` stands in for a UPI payment provider. Nothing reaches a bank or a real UPI app, and
  every screen that shows its work says "Simulated". It refuses any UPI ID that doesn't end in `@sim`, and any single
  payment over UPI's ₹1,00,000 limit.
- **One module.** All payment links, supplier payments and refunds go through `lib/upi` (`gateway.ts`); payment
  callbacks are signed and read in `callback.ts`. A real provider would replace only those two files.
- **What it does:** a payment link per unpaid order (a pay page on this app, plus a `upi://pay` link for a QR code,
  with the amount fixed), paying a supplier's UPI ID, refunding a payment by its UTR (the bank's 12-digit reference).
- **Who may use it:** the Guard's executor (after APPROVE), the store routes (a customer paying their own order) and
  the callback route. Nothing else, and never anything under `lib/ai/`. ESLint enforces this.
- **Idempotency.** Every id it hands out is made from the action's idempotency key (which includes the demo run id):
  the same request always gets the same link or payment.
- **Callbacks.** The simulated provider tells the shop about payments the way real providers do: a signed callback
  (HMAC-SHA256 with `UPI_CALLBACK_SECRET`). Check the signature first; if it fails, reject and change nothing.
  Record each event id once (`lib/store`) and ignore one already recorded. Every handler is idempotent.
- **No fee.** UPI payments to a shop carry no fee: record the full amount as money in.
- **Right copy.** Every payment request carries the visitor's `storeId`; callbacks use it to update the right copy.
- **Fresh links.** Create payment links when a reminder is approved, never in the seed.
- **Traceability.** Store payment request ids and UTRs on our records and on receipts.

---

## 7. Design

The new laptop flow lives at `/app` (`components/tmrw/`): login → 9-step setup → station → train arrival → window seats
(Calendar, Ventures, Insights) with a top dock (Settings, Daily brief, Requests, Pro). It follows the design handoff
in `design/tmrw-handoff/` (in the repo; the artwork the app uses is cut from it into `public/tmrw/`). The windows are
"Coming soon" placeholders until they're designed. As of the 7 Dec integration, `/` is the public landing page
(`components/landing/site/`), the installed-app start URL is `/today`, and `/app` has no link from the landing
page or owner navigation yet - grounding it is still open work, not a migration. The assistant is called Pip. Writing rules from the handoff: use a
hyphen, never a middle dot; no lightning-bolt icons. The old "banknote / money desk" screens under `/today` are going
away. These rules stay:

- **Planner, not dashboard.** Inspired by Notion and calendar apps. No KPI tiles, no acronyms (GMV, AOV, WoW), no
  past-only charts. Show one clear next action, not a list of metrics. Presenting information well is the product.
- **Colour carries meaning, and never alone.** Short is red, tight is amber, covered is green, everywhere. Every
  coloured mark also has a word (Covered, Tight, Short, Approved, Needs your OK, Blocked). Text meets WCAG AA.
- **Voice.** A calm, sharp shop manager: short sentences, real amounts, real dates ("Thu 10 Dec"). No exclamation
  marks. Never "unlock", "seamless", "supercharge" or "AI-powered". Money is in rupees with Indian grouping (₹1,50,000).
  Sentences use whole rupees, shortfalls rounded up; receipts and tables show paise (₹1,234.50).
- **Simulated means labelled.** Anything simulated says "Simulated".
- **Layout.** Phone-first at 390px, and finished at 1280px (most judges use a laptop).
- **Motion** only when it shows something happening; respect `prefers-reduced-motion`.
- **States.** Every screen has a real empty, loading and error state.
- **Never:** glassy cards, sparkle icons, icon-in-a-circle card grids, stock
  illustrations, lorem ipsum, unlabelled charts.

---

## 8. Tech stack

- **Versions are pinned** in `package.json`. Don't upgrade a major version without the team:
  Next.js 16.4 (App Router; middleware is now `proxy.ts`), React 19.3, TypeScript 6.0 (typescript-eslint does not
  support TypeScript 7 yet), Tailwind 4.3 (CSS-first config, no `tailwind.config.js`), Prisma 7.10 (npm's `latest`
  tag points at an 8.0 release candidate: don't install it), AI SDK 7, zod 4, Vitest 5, ESLint 9, Node 22.
- **App:** Next.js (App Router) + TypeScript (strict). One app for pages and API routes.
- **UI:** Tailwind CSS. Phone-first, installable as a PWA.
- **Data:** PostgreSQL on Supabase + Prisma 7.
  - The app connects through Supabase's pooled URL (`DATABASE_URL`) via `@prisma/adapter-pg` in
    `lib/shared/db.ts`. The Prisma CLI (migrations) uses `DIRECT_URL` via `prisma.config.ts`.
  - The Prisma client is generated into `generated/prisma` (gitignored). Import it from
    `@/generated/prisma/client` only in `lib/shared/db.ts` and inside `lib/` modules; never edit `generated/`.
  - Migrations run with `prisma migrate deploy` on deploy. Never run `prisma migrate reset` against Supabase.
  - Region: Supabase in Paris (`eu-west-3`).
  - A free uptime pinger opens `/api/health` every 10 minutes. That stops Supabase pausing the project. `/api/health` stays fast: one `SELECT 1`, nothing else, never cached.
- **Payments:** simulated UPI only (section 6).
- **AI:** AI SDK (package `ai`): SIE's DeepSeek-V4.1-Flash first, Google Gemini (`@ai-sdk/google`) as backup
  (section 5), for Ask, drafted reminders and explanations. Gemini's free quota ran out on 6 and 7 Dec; SIE has no
  daily cap.
- **Superlinked SIE** (`@superlinked/sie-sdk`, `lib/sie`): the inbox agent's models, on SIE Serverless.
- **Tables and charts:** AG Grid Community for tables, AG Charts Community for the forecast chart. Both are
  hackathon sponsors (AG Grid has the biggest sponsor prize), so use them meaningfully and style them in our
  design. Never import `ag-grid-enterprise`, `ag-charts-enterprise` or enterprise-only features.
- **Heavy libraries stay off the phone.** AG Grid and AG Charts are laptop-only: load them with dynamic
  import on their own routes, never on phone screens.
- **Motion:** plain CSS animations everywhere, the landing page included (no animation library).
- **Tests:** Vitest for unit tests, Playwright for the end-to-end demo test.
- **Hosting:** Vercel, with the server in Paris (`cdg1` in `vercel.json`), next to the Supabase database. Every push
  to `main` deploys the live site, without waiting for the GitHub check: run `npm run check` before pushing. A
  production deploy applies the migrations first (`scripts/vercel-build.sh`); preview deploys of other branches never
  change the database. Vercel's cron calls the daily check (`/api/cron/monitor`, with `CRON_SECRET`). Vercel refuses
  a request over 4.5 MB, so files sent to the inbox are capped at 3 MB (4 MB once base64-encoded). New keys reach
  only new deploys: redeploy after changing one. The live site is https://tmrw-inferathon.vercel.app (`APP_URL`); the
  earlier Render setup (`render.yaml`) was removed on 7 Dec.
- **Package manager:** npm.

---

## 9. Code conventions

- **TypeScript strict.** No `any`. Parse unknown data (requests, env, AI output, payment callbacks) with zod.
- **Money is integer paise.** The `Cents` type from `types/` holds paise, 1/100 of a rupee (₹72.50 is 7250), and
  database columns ending in `Cents` hold paise too. Never floats for money. Format only for display, through
  `lib/shared/money` (`formatRupees`, `formatCents`, `formatShortfall`, `rupeesToCents`).
- **Dates.** Business dates are `YYYY-MM-DD` strings in the store's time zone. "Today" and "now" come only from
  `lib/shared/clock`, which honours `DEMO_TODAY`. Never call `new Date()` or `Date.now()` in business logic.
- **Module boundaries.** Each `lib/<module>/` exposes its public API from `index.ts`. Other code imports only
  `@/lib/<module>`, never deeper files. Data passed between modules uses the types in `types/`. ESLint enforces
  this. The one exception is `lib/shared`: it has no index, so import its files directly
  (`@/lib/shared/money`). That keeps the database client out of browser bundles.
- **No database?** Modules fall back to the demo seed (`lib/demo`), never to separate fake data.
- **Store-scoped data.** Every table that holds store data has a `storeId` column.
- **Environment.** Read env only through `lib/shared/env.ts` (zod-validated). Secrets only in `.env` (gitignored).
  `.env.example` lists every key with no real values.
- **Tests.** Unit tests sit next to the code as `*.test.ts`, inside the owner's folder. End-to-end tests live in
  `tests/e2e/`.
- **Public repo.** MIT `LICENSE`. README with setup and run steps. No secrets, real customer data or credentials in
  code, commits, logs or screenshots.

### Environment keys (`.env.example`)

```
DATABASE_URL=                   # Supabase pooled connection (app at runtime)
DIRECT_URL=                     # Supabase direct connection (migrations)
DEMO_TODAY=2026-12-03           # the fixed "today" for the demo (Thu 3 Dec 2026)
APP_URL=http://localhost:3000   # public base URL; on Vercel: the project's https://<project>.vercel.app link

UPI_CALLBACK_SECRET=            # signs simulated UPI payment callbacks; required in production

AI_MODEL=                       # Gemini model id with tool calling + structured output
GOOGLE_GENERATIVE_AI_API_KEY=
OPENROUTER_API_KEY=             # only if we switch provider

SIE_API_KEY=                    # Superlinked SIE key (US region), for the inbox agent
SIE_BASE_URL=                   # only for your own SIE server; empty = SIE Serverless
SIE_CHAT_MODEL=                 # the SIE model that writes and answers; empty = DeepSeek-V4.1-Flash, "off" = Gemini only

WHATSAPP_NUMBER=                # real WhatsApp (lib/whatsapp): the number visitors send to
WHATSAPP_VERIFY_TOKEN=          # any long random string, also typed into Meta's webhook settings
WHATSAPP_APP_SECRET=            # Meta app secret: checks each webhook's signature
WHATSAPP_ACCESS_TOKEN=          # downloads photos and voice notes, sends replies to the linked phone
```

---

## 10. Workflow

- **Never edit** `generated/` (Prisma client output), `node_modules/`, `.next/`.
- **Changes to `types/` or `prisma/`** affect the whole app; say what you changed and why.
- **New dependency?** Say which and why before installing it.
- **After each change:**
  1. run `npm run check` (lint, typecheck and unit tests), and `npm run e2e` if you touched the demo flow;
  2. report the real result; never claim something works without running it;
  3. give exact steps to test it by hand: URL, what to click, what to expect, with amounts.
- **Windows note:** run `npm run check` from `C:\Users\...` with a capital drive letter. Opened as `c:\...`,
  Vitest loads itself twice and every test file fails with "Cannot read properties of undefined (reading 'config')".
- **Git:** anyone on the team can commit and push (section 1). `main` must always pass `npm run check` (GitHub runs it on every
  push and the host deploys from `main`). No `Co-authored-by` trailers or AI/tool attribution in commits or PRs.

### Commands

| Command | What it does |
|---------|--------------|
| `npm run dev` | Start the app locally (http://localhost:3000) |
| `npm run build` | Generate the Prisma client and build for production |
| `npm run lint` | ESLint, including the import-boundary rules |
| `npm run typecheck` | Generate types, then `tsc --noEmit` |
| `npm test` | Vitest unit tests |
| `npm run e2e` | Playwright end-to-end tests (starts the dev server) |
| `npm run check` | lint + typecheck + unit tests. Run before every push |
| `npm run db:migrate` | Apply migrations (`prisma migrate deploy`, uses `DIRECT_URL`) |
| `npm run db:reset` | Delete every demo copy and recreate the local one from the seed |
| `npm run db:generate` | Regenerate the Prisma client after a schema change |
| `npm run accuracy` | The inbox agent's accuracy test, against plain Gemini (live SIE and Gemini: once per change, `evals/inbox`) |

---

## 11. What's left to build

Anyone can pick up any item. Say in the team's WhatsApp group which one you're taking, so two people don't build
the same thing. When it's done, tick it here (`[x]`) in the same commit.

### A. Needed to submit

- [x] **Docker.** A `Dockerfile` and `compose.yaml` (plus `.dockerignore`, entrypoint runs migrate + seed-if-empty):
  `docker compose up` starts the app and a Postgres database with the demo shop loaded. Keys come from `.env`,
  never baked into the image. Done when, on a clean machine, `docker compose up` and then http://localhost:3000
  shows Chashni Sweets. Verified 7 Dec on a fresh clone with no `.env` (Colima on a Mac): all 20 migrations applied,
  the app healthy, every page 200 and Chashni Sweets' short day on Thu 10 Dec. Two fixes made it start: the image
  now carries the Prisma CLI the entrypoint needs (it was a dev dependency, left out), and `compose.yaml` gives
  `UPI_CALLBACK_SECRET` a local-only default so simulated payments can be signed without a `.env`.
  Re-verified 8 Dec after the audit recovery: the runner image also carries `scripts/`, `lib/`, `types/` and
  `tsconfig.json` (the seed script's import closure), and the entrypoint aborts loudly if the seed script is
  missing instead of silently starting an empty shop; a fresh-database smoke (migrate + seed + health + pages
  200) passed. This host has no Compose plugin, so that smoke ran the same two services by hand on a private
  network; CI builds the image but does not run a compose smoke.
- [x] **CI: the checks.** `.github/workflows/check.yml` runs `npm run check`, the production build, the
  end-to-end test (`npm run e2e`), a Docker build and a gitleaks secret scan on every push. Verified 8 Dec on
  the audit-recovery tree: `npm run check` (84 test files passed, 1 skipped; 738 tests passed, the 12
  DB-integration tests skipped locally without `TEST_DATABASE_URL`), and the 12 DB tests in
  `tests/db/financial-concurrency.integration.test.ts` pass against a disposable Postgres when both URLs point
  at it. CI now sets `TEST_DATABASE_URL` identical to `DATABASE_URL`, so the DB suite runs in CI instead of
  skipping. The supplier-ask e2e drives the real route (no interception, no conditional skip) and asserts the
  simulated outbox when SIE is configured in the server env, or the fail-closed outcome when it is not.
- [x] **Hosting.** A Supabase project (Paris) and a Vercel project, section 8. Keys go into Vercel's Environment
  Variables, never the repo; a production deploy runs the migrations. Done 7 Dec: live at
  https://tmrw-inferathon.vercel.app, with the integration branch merged into `main` and its migrations applied.
- [x] **README.** Setup steps, how SIE is used (each model and its job), what tmrw does, and the accuracy numbers from
  `evals/inbox/results/practice.md` (run on the final code on 7 Dec: 37 of 41 vs plain Gemini's 28; the agent
  side re-run live on 8 Dec after the audit fixes, agent-only, still 37 of 41 with 0 went-ahead-wrong - the
  Gemini column remains the saved 7 Dec baseline, and both columns rescore exactly from the saved answers), with
  the earlier runs kept as dated history. The committed artifact keeps its 7 Dec provenance. The hidden-set
  number is still to come.
- [ ] **Hidden test set.** 20 messages written by someone who hasn't read the agent's code, in
  `evals/inbox/hidden.json` (format and rules in `evals/inbox/README.md`). Run `npm run accuracy -- --set hidden`
  once, then commit the set and its results.
- [ ] **Real samples.** A voice note recorded by a person, with shop noise; one real WhatsApp voice note (`.opus`), to
  check SIE's Whisper reads that format; more bill photos and payment screenshots (made up: no real people's data).
- [x] **Demo video (2 to 3 minutes) and slides.** Video: https://youtu.be/rQsfO78hxKc (2:59, recorded from the live
  site). The pitch deck is shared with the submission.
- [x] **Ask the organisers** for the submission deadline: Mon 7 Dec, midnight IST (section 0).
- [x] **Sat 5 Dec:** read the official briefs and scoring, then update section 0 and this list. Done: section 0.
- [x] **Check every fact in the pitch.** The deck quotes no outside reports; its numbers are our own measurements
  (the accuracy run, the test count, SIE credits).
- [x] **Before judging:** wake the SIE models so the first judge doesn't wait about 20 seconds. `/api/warm` wakes every
  model; an UptimeRobot monitor calls it every 10 minutes (keep it on until 12 Dec, and again for 20 Dec).

### B. Agent features (suggested order)

Rules for every feature: sections 3 and 5. AI reads and drafts; code works out every amount and day; nothing changes
until the owner taps Keep; anything that moves money or contacts a customer goes through the Guard; anything
simulated says "Simulated". Each feature gets unit tests (recorded SIE replies, no live calls in tests), a line in the
README's "What tmrw does" list and, if the inbox agent handles it, a few cases in `evals/inbox/practice.json`.

1. [x] **WhatsApp order becomes a real order.** Done on `main`: Keep creates a real unpaid `Order` with `OrderItem`s
   priced by code from `Product.priceCents` (`lib/inbox/changes.ts` `createOrderFrom`); unknown item, no price or
   no day asks the owner. Caveats: consent is a note in the proposal (new customers default to reminders off),
   not a separate owner question; a first order is created unpaid (not forecast-counted) rather than put on a
   Guard risk hold. Recovery reminds only with consent.
2. [x] **Udhaar check.** When an order comes from a customer who still owes money or has paid late before, say so
   with numbers from code: "Shubh Vivah still owes ₹48,000, due Tue 1 Dec. Ask for half in advance before you
   start." What a customer owes is already in the inbox agent's context (`owes` in `pipeline.ts`); add how late
   their past orders were paid.
3. [x] **Short payment.** A verified part payment keeps the unpaid balance open; code works out the gap and the agent
   reads a stated reason (such as kata hua, damage, discount or TDS). The owner chooses to accept the deduction or leave
   the remainder in Recovery. No message is sent automatically; any reminder and follow-up payment still go through the
   Guard. Tests cover a ₹27,000 payment against a ₹30,000 order.
4. [x] **What-if in Ask.** "Sharma ko 10 din aur de dun?", "What if Shubh Vivah pays on the 15th?": a new read-only
   tool in `lib/ai/ask.ts` that moves that money and returns the new forecast from `previewAdjustments`
   (`lib/forecast`): the first short day and by how much. Moving money coming in may need a new `Adjustment` kind in
   `lib/forecast/engine.ts`. Code answers; the AI only explains.
5. [x] **Ask the supplier for more days.** When a short day is coming, draft a polite WhatsApp message, in the
   supplier's language, asking to pay one bill a few days later: sized to the gap, mentioning how reliably the shop
   has paid them (counted by code from history). Draft it in `lib/ai` like `reminder.ts`, checked by `checks.ts`,
   with a template fallback; it goes to the simulated outbox. When the supplier's reply is forwarded ("theek hai, 12
   ko de dena"), the inbox agent already proposes moving the payment, and the short day turns green.
   Done (Task 4, branch `person2/b5-b8`): `lib/ai/supplier.ts` drafts in English, Hinglish or Hindi (owner picks in
   the recovery UI); code checks the amount, both dates with their months, the greeting and the request phrasing,
   and rejects discounts, fees, guarantees, threats and any claim the supplier already agreed, else the template
   is used. `proposeSupplierExtension` (`lib/recovery/index.ts`) fails fast on duplicates before drafting, the
   planner's ASK_SUPPLIER date is carried on the plan action, and `POST /api/recovery/supplier-ask` submits to the
   Margin Guard (always ESCALATE), so the owner approves the exact text in Approvals before the simulated outbox.
   Verified against a real database (Task 4 final): the milk bill works via its forecast-projected due (DETECTED
   payees have no Due row); approval executes to the simulated outbox with the exact approved text and the due
   date unmoved; a repeat before approval is refused. `OutboxMessage.orderId` is nullable since migration
   `20261206120000_supplier_outbox_order_optional` (supplier messages have no order) - deploy it wherever the app
   already runs. The draft names how many payments the shop has made to the supplier (counted from the ledger, shown from 3 up, any other number rejected). Not done: live Gemini
   drafting is unverified (no key in this environment; tests use mock model replies).
6. [x] **Supplier owes you: damaged goods and adjustments.** Done on `main`: a supplier-credit message records
   what the supplier owes (`SupplierCredit` table, migration `20261206150000_supplier_credit`); when the next bill
   arrives, code distinguishes a shown adjustment line (marks it shown and records a non-cash
   `FinancialAdjustment`) from a lower total with no line (asks, never counts it as fulfilled) and from missing
   (asks). Not done: no drafted reminder to the supplier when the credit is absent - the owner gets the question.
7. [ ] **Supplier owes you: cashback and schemes.** "December scheme: 100 kg ghee before 15 Dec, 5% cashback": save
   the scheme's terms; code adds up that supplier's bills; once the shop qualifies, work out what's owed (₹2,100 on a
   ₹42,000 bill) and check it arrives (a credit note, or a lower bill). Same table as item 6.
8. [x] **Bolo: a voice button.** The owner holds a mic button and speaks in Hindi or Hinglish. SIE Whisper writes it
   down; SIE's sorting model decides whether it's a question (to Ask), news (to the inbox agent) or a request (a
   reminder or a moved payment: a proposal to the Guard). The answer shows on screen and is read out loud with the
   browser's own voice (`speechSynthesis`, `hi-IN`). Recording uses the browser's `MediaRecorder`: no new library.
   Speaking never moves money.
   Done (Task 4, branch `person2/b5-b8`): hold-to-speak (plus a keyboard Start/Stop toggle and a typed fallback) in
   `components/bolo/`, embedded in Ask; `POST /api/bolo/transcribe` reads the recording with the existing SIE
   Whisper model (`lib/bolo/`), rate-limited per visitor and per IP; the transcript is shown editable, then
   `POST /api/bolo` answers read-only through the existing Ask engine, with code-built owed answers, unknown-name
   clarification, and a refusal for spoken commands (nothing is sent or moved from Bolo). Owed answers are net of
   verified partial settlements (Promise Memory allocations on this branch): a ₹48,000 promise with ₹25,000
   verified paid is reported as ₹23,000 pending, never ₹48,000 still owed. The answer is read aloud
   with `speechSynthesis` (`hi-IN` only for Devanagari text; Roman Hinglish uses the default English voice).
   Not done: there is no sorting-model routing to the inbox agent or to Guard proposals - every voice question goes
   to Ask, and commands are refused with a pointer to the app screens. Live Whisper, a real microphone and a real
   Hindi voice are unverified (no `SIE_API_KEY` here; tests mock the browser APIs and the two routes).
9. [x] **Privacy shield.** Done on `main`: `lib/ai/shield.ts` runs SIE `superlinked/pii-redact` plus code
   regexes before Gemini drafts and Ask, hides values in tool outputs, and restores them in answers
   (`lib/ai/run.ts`, `lib/ai/ask.ts`). Bounds, honestly: the SIE scan sees the first 1,500 characters (the code
   pass covers the full text, so unknown Hindi names past the cap can reach the model), system prompts are not
   shielded (shop name and date only), and live Hindi PII behaviour is unverified (no `SIE_API_KEY` here).
10. [x] **Read a whole chat.** Done in the integration (`lib/chatimport/`, mounted on `/inbox`): Android and
    iPhone exports parse deterministically (full multiline headers only, DMY/MDY auto-detect with an ambiguity
    prompt, timestamps kept at +05:30, caps 3 MB / 5,000 messages); small talk is skipped by code; business
    messages run through the inbox agent in bounded batches (60 reads per run, resumable across runs via a
    stored `processedAt` marker, so re-imports never duplicate proposals or records). Imported messages are
    stored (`ImportedMessage`, fingerprint-unique per store) and become keyword-searchable immediately and
    semantically searchable once indexed. Not done: there is no separate "still open" summary list - the
    proposals themselves are the review queue.
11. [x] **Search old messages.** "Ghee wale ne rate ke baare mein kya bola tha?" finds the forwarded message, in any
    language, with SIE's embeddings (`multilingual-e5`) and reranker (`Qwen3-Reranker`). Ask the team before adding a
    database extension or a library.
    Done: `/search` page (secondary nav), `GET /api/search`, `searchMessages` in `lib/search/messages.ts` (the
    deployed models are Qwen3-Embedding and Qwen3-Reranker, not multilingual-e5; raw scores never leave the
    server). Kept inbox messages are indexed on Keep; imported chat messages are keyword-searchable at once and
    semantic-searchable once indexed. A fresh demo copy finds nothing until a message is kept or a chat is
    imported. Not verified with live SIE.
12. [x] **Share from WhatsApp.** A share target in `app/manifest.ts`, so on Android WhatsApp's Share menu sends a
    message, photo or voice note straight to `/inbox`. Needs the app installed; iPhone doesn't support it.
13. [x] **Real WhatsApp.** After hosting: Meta's WhatsApp Cloud API sends messages that reach the shop's
    number to a webhook route, which runs the inbox agent. Reminders stay simulated, so a real customer is never
    messaged by mistake. Forward-and-paste stays as the backup. Keys only in `.env`.
    Built, not yet tried live (`lib/whatsapp`, README there): `/api/whatsapp/webhook` checks Meta's signature,
    answers at once and reads afterwards (`after()`); a visitor links their phone to their copy on `/inbox` with a
    code (`tmrw K7Q2MP`) and picks which contact it plays; only linked phones are read (no SIE credit for strangers);
    the phone number is stored only as an HMAC; photos and voice notes download from the Graph API (v26.0, 4 MB).
    Two new tables (`WhatsAppLink`, `WhatsAppMessage`, migration `20261206180000_whatsapp`).
    Live run Mon 7 Dec 00:06 (Meta test number, hosted site): a phone linked with a code and a Hinglish milk-bill
    text read end to end (Checks passed, 19 SIE credits). Meta's test setup only subscribed its own app: tmrw's had to
    be subscribed with `POST /{WABA_ID}/subscribed_apps` (lib/whatsapp/README.md). Then, the same day: replies, only
    to the linked phone (blue ticks, then a code-built summary with the /inbox link; `replies.ts`, `send.ts`), a
    waiting code kept when "plays" changes, and codes accepted after autocorrect. Live, Meta accepts each reply and
    then fails it (131031 "Business Account locked": WhatsApp Manager says "Account restricted: verify your
    business"). A hackathon project can't verify, so replies stay built but undelivered; blue ticks work, and
    "typing…" is off so the phone doesn't wait for a reply. Not verified live: Whisper on a real WhatsApp `.opus`.
14. [x] **Small extras.** Vague dates: when the agent asks about "mahine ke end tak", suggest the date ("Thu 31
    Dec?"). Screenshots: catch a UTR that was already used for another order.
    Done: `askForDay` in `lib/inbox/dates.ts` adds code's suggestion (month end: the month's last day; next week:
    next Monday; "jaldi": none) to the question, never as the date. A UTR in the records but paid by a different
    customer becomes a NOTE warning; the same customer's old UTR while another order is unpaid adds a question.

### C. Not now (ask the team first)

- **Razorpay.** Its test mode is fake money too, judges score the agent and SIE, and section 6 says simulated UPI
  only. If tmrw goes live later, only `lib/upi/gateway.ts` and `lib/upi/callback.ts` change.
- **Discount negotiator.** An agent that offers discounts by itself makes promises with the owner's money. If it's
  ever built: the owner sets the limits, every offer is a proposal, and the Guard checks it.

## 12. Implementation milestones (Tasks 0-3, as of Sat 5 Dec 2026)

Concise status for future agents. Full detail lives in the Task 1-3 reports and git history.

- **Task 0 (baseline):** Next.js 16 + Prisma 7 + Supabase + simulated UPI + Margin Guard + forecast + month page + inbox agent (parts 1-4) + recovery candidate reminders. Local DB migrated; unit tests green.
- **Task 1 (finance foundation):** Promise Memory data model (`Promise`, `PromiseHistory`, `Settlement`, `SettlementAllocation`, `FinancialAdjustment`), versioned revisions, idempotent settlements, adjustments. `lib/promises`.
- **Task 2 (autonomous intelligence):** per-visitor clocks and demo copies, monitoring leases (`MonitorRun`), event triggers, SIE evidence indexing/retrieval (`MessageEmbedding`), recovery planner scaffolding, Promise Impact Chain math (`lib/forecast/impact.ts`), ASK_SUPPLIER action.
- **Task 3 (integrated agent):** authoritative Promise accounting in the forecast (no legacy `EXPECT_MONEY` income), settlement allocation on real payment routes (partial payments), SIE evidence wired into inbox resolution, multi-option recovery planner + supplier negotiation lifecycle + bounded auto-replanning, Promise Memory and Recovery UI, per-store clock wiring, security hardening (callback amount check, cross-tenant filters, demo-only cleanup, crypto store IDs, timing-safe cron, sanitized health). Verification: `npm run check` (51 files, 361 tests), `npm run build`, `npm run e2e` (24 passed). 16 local commits ahead of `origin/main`.

- **Integration (7 Dec, branch `integration/final-release`):** all team branches consolidated onto `origin/main`
  (`5d413fd`): Person 3 search/chat-import (remote `b0af3e4` plus the expanded local worktree version, which
  supersedes the remote parser-only B10), the landing redesign (`e69ba70`), then cross-feature fixes - forecast
  pending-vs-promise dedupe, Bolo `PARTIALLY_PAID` and commitment amounts, allocation caps re-checked under row
  locks inside the transaction with duplicate-callback healing and UTR-conflict skips, Impact Chain
  before/after correction, recovery planner base-forecast memoisation with the page rendering the top 15 of
  its options (2,141 computed on the demo copy; page responds in ~1.3s warm locally, ranking unchanged),
  guarded monitor writes, supplier-ask lifecycle (WAITING row on execution, acceptance on kept moved payment,
  refusal at read time including the WhatsApp path, expiry/refusal replanning from cron), durable chat-import
  idempotency, fail-closed tenant gate, demo-login and search rate limits, security headers, owner-confirmed
  cash/BROKEN outcomes on `/promises`, and per-store planner dates. New migrations are additive:
  `20261207120000_chat_import_search`, `20261207130000_chat_import_processed`, `20261207140000_monitor_lease_unique`
  (dedupes ephemeral monitor rows, then a partial unique index). Verified on the integrated tree: clean-database
  migrations (19) and an upgrade from the previous main schema, idempotent seeding, `tests/db` concurrency tests
  (8 passed on disposable Postgres), and e2e as listed under CI above. Independent financial/security and
  product reviews found no safety blockers; their should-fix suggestions were applied or are listed below.

### Completed and verified
Promise Memory accounting, revision history, settlement allocation (caps include priors, re-checked under locks),
forecast double-counting prevention (pending orders deduped against promises at both load and engine layers),
per-store clock, monitoring leases (EVENT claims unique-backed; guarded status/version writes), event triggers,
SIE evidence indexing/retrieval (recorded replies in tests), Promise Impact Chain UI, recovery planner (ranked,
30-day validated), recovery lifecycle wired (create on supplier-ask execution, accept/refuse/expire transitions,
bounded replanning from cron expiry and read-time refusals), Margin Guard (9 rules), Promise Memory UI with
owner-confirmed cash/BROKEN outcomes, Recovery UI (top-15 rendering with the best supplier ask pinned in;
refused/expired/waiting asks are excluded from options and shown as rejected with reasons), Ask what-if previews
(by promiseId), Bolo read-only answers net of settlements, chat import with durable dedupe, semantic/keyword
search over kept and imported messages (evidence search fails closed with no hits when the query cannot be
embedded), judge-facing demo routes, CI workflow (including the Postgres suite, via `TEST_DATABASE_URL`),
landing page (real components, links and claims audited), outgoing guard fail-closed when SIE is unconfigured
and checking the final sent text including payment links, the Approvals page showing the exact draft text being
approved, verified-only settlement accounting with a per-obligation cap (8 Dec audit recovery: the unmerged
QA fixes from `063b2f4` were recovered per hunk and adapted; `npm run check` 738 passed, disposable-Postgres
suite 12/12, live agent accuracy 37/41 agent-only with the Gemini column the saved 7 Dec baseline).

### Implemented but partially verified
README (complete except hosted link and hidden-set number), real
samples (synthetic Mac TTS), monitoring crash/stale-worker behaviour (unit + DB tests; SCHEDULED claims can
still race benignly), SIE live calls verified 8 Dec (accuracy agent run and outgoing guard; recorded replies in
tests), Gemini live rerun not repeated (saved 7 Dec baseline, rescored exactly),
partial-payment heal on duplicate delivery only (a crash between the ledger transaction and allocation heals on
provider redelivery; there is no sweeper), Bolo e2e still intercepts its two API routes (the browser
media/speech APIs are the legitimate mock boundary), Bolo sorting-model routing (every voice question goes to
read-only Ask).

### Not implemented
Hidden inbox test set and its scored run, cashback/scheme tracking (item B7), supplier-language reliability mention in
extension drafts, a drafted supplier reminder when a credit is missing from a bill. Persisted automatic
replanning: the recovery plan is still computed on read from today's persisted outcomes (refused/expired asks
excluded), not stored as a snapshot, and verified payments do not by themselves trigger a replan. The demo
visitor cookie is unsigned (48-bit store ids, unlimited minting) and rate limits are in-memory per process:
accepted risk for synthetic demo data, blockers before any real merchant data.

### Blocked
WhatsApp replies: Meta paused our unverified WhatsApp app on 7 Dec, and Twilio's trial number (used since) sends only
Twilio's own template messages. Incoming WhatsApp messages are read live through Twilio; replies wait for a verified or
paid WhatsApp sender.

### Deployment safety
Hosting moved to Vercel on Sun 6 Dec (section 8): every push to `main` deploys, and a production deploy applies the database migrations first. Migrations must only add things (new tables, new columns with defaults), so a rollback to an earlier deploy keeps working. The 7 Dec integration branch was merged into `main` the same day (`55409dc`); its migrations `20261207120000`, `20261207130000` and `20261207140000` were applied additively by that deploy.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
