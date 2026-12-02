# lib/ai/


**What goes here:** everything that calls a language model. AI never calculates money and never moves money
(AGENTS.md sections 3 and 5): it can't import `lib/upi`. Every function falls back to calculated numbers or a template when the model is off,
slow, wrong or failing, so AI failure is never app failure.

| File | What it does |
|------|--------------|
| `model.ts` | The ONLY provider import. Gemini through the AI SDK (`@ai-sdk/google`). `AI_MODEL` (default `gemini-3.5-flash-lite`) and `GOOGLE_GENERATIVE_AI_API_KEY` may each hold several comma-separated values. Switching to OpenRouter means editing only this file (instructions inside). |
| `pool.ts` | Keeps us inside the free limits: each (model, key) pair has its own budget (`AI_MAX_REQUESTS_PER_MINUTE`, default 8; `AI_MAX_REQUESTS_PER_DAY`, default 200). Keys take turns; a later model is used only when every key for the earlier one is spent; a key Google says is out of quota rests (a minute, or an hour for a daily quota). Over budget, no request is made and the plain fallback is shown. |
| `ask.ts` | Ask chat, in English, Hindi or Hinglish. The model may only answer through four read-only tools backed by lib/forecast: `getForecast`, `listDues`, `canAfford(amountRupees, date)`, `listRecentPayments`. Code checks the answer; the facts under it are code-built. `plainAnswer` answers the same questions without AI, and reads amounts the way owners write them (₹20,000, Rs 20000, 20k, 2 lakh, 20 hazar) and Hindi day names (somvar, shanivar). |
| `checks.ts` | Voice rules (no `!`, no emoji, banned words) and "no number that wasn't given" (₹1,20,000 and ₹120000 count as the same number). |
| `reminder.ts` | The payment reminder: polite, "Namaste", a person greeted as "Sunita ji", a business by its name. Structured output, zod-checked: one `{payment_link}`, no number but the order number and the exact amount. Template as fallback. |
| `explain.ts` | One line under the headline on why the short day is short, and one under each found payment on what it was found from. Templates as fallback; remembered for an hour. |
| `limit.ts` | Per-visitor limit: 8 AI answers in 10 minutes, 40 a day. Over it, answers come from code with a note. |
| `run.ts` | The model calls, with a 20-second limit and one retry. AI texts are remembered for a day by the facts they were written from: every visitor's copy has the same facts at the same story step, so after the first visitor the rest cost no requests. A fallback is never remembered. |

Labels follow AGENTS.md: "Written for you from your forecast, and checked", never "AI-powered".

Tests: `pool.test.ts` (keys taking turns, budgets, resting, failover), `ask.test.ts` (sample questions against the demo forecast, in English and Hinglish; AI answers kept only when
their numbers come from the tools), `checks.test.ts`, `reminder.test.ts`, `explain.test.ts`, `limit.test.ts`. They use
the AI SDK's mock model: no network.
