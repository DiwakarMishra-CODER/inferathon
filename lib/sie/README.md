# lib/sie/

The **Superlinked Inference Engine** (SIE), the hackathon's sponsor tool: small open models behind one API. This is
the only module that imports the SIE SDK (`@superlinked/sie-sdk`, ESLint enforces it). It offers nine calls, each
returning what it cost and how long it took, for the agent's work panel:

| Call | SIE operation | Used for |
|------|---------------|----------|
| `transcribe` | `extract` with audio | Voice notes (Whisper; Hindi works) |
| `readImage` | `extract` with an image | Bill photos and payment screenshots (LightOnOCR) |
| `chat` | `chatCompletions` | Hinglish and Hindi to plain English (Qwen) |
| `decide` | `extract` with a typed choice | What a message asks for, with a probability per option (GLiNER2.5-Decide) |
| `fields` | `extract` with a schema | Amount, day, item, reference as spans of the text (gliner2) |
| `rerank` | `score` | Which of a customer's orders a vague promise is about (Qwen3-Reranker) |
| `embed` | `encode` | Earlier messages found by meaning (Qwen3-Embedding) |
| `findPersonal` | `extract` | Names, phone numbers and UPI IDs to hide from Gemini (`superlinked/pii-redact`, `lib/ai/shield.ts`) |
| `guard` | `chatCompletions` | Every outgoing message, judged as the shop's reply: Safe, Unsafe or Controversial with categories (`Qwen/Qwen3Guard-Gen-4B`). `checkOutgoing` in `outgoing.ts` lets only "Safe" out and fails closed; the Guard's executor and WhatsApp replies call it |

**Errors** follow the SIE cookbook's rule. A refusal every call would repeat (bad key, no credit, spend limit, unknown
model) is `SieStopped`: the caller stops and says so. Anything that may pass (a timeout, a busy or loading model, a
5xx, a rate limit) is `SieUnsure`: the inbox turns that message into a question and carries on. When the field model
finds nothing, SIE Serverless answers HTTP 500 with "...without a valid conserved billing settlement"; that's read as
"no fields".

**Set up:** `SIE_API_KEY` in `.env`, from console.superlinked.com (US region). Or `SIE_BASE_URL` for your own SIE
server. Without either, the inbox says it isn't set up and everything else works.

**Cost:** 1 credit = $0.00001. A Hinglish message through the whole agent is about 18 credits.
