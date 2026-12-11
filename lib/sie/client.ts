import {
  AccountInactiveError,
  InsufficientCreditsError,
  RequestError,
  SIEClient,
  SpendLimitError,
  type ChatCompletionRequest,
  type ExtractResult,
} from "@superlinked/sie-sdk";
import { getEnv } from "@/lib/shared/env";

/**
 * The ONE file that imports the SIE SDK (ESLint enforces it). Small, typed calls for the jobs tmrw gives SIE models,
 * each returning what it cost and how long it took, for the agent's work panel. No business rules here: those are in
 * lib/inbox.
 *
 * Errors follow the SIE cookbook's rule. A refusal every call would repeat (bad key, no credits, spend limit, unknown
 * model) is `SieStopped`: the caller stops and says so. Anything that may pass (a timeout, a busy or loading model, a
 * 5xx, a rate limit) is `SieUnsure`: the caller turns that message into a question for the owner and carries on.
 */

export interface SieCallInfo {
  model: string;
  ms: number;
  /** Credits SIE reported for the call (1 credit = $0.00001), or null when it didn't say. */
  credits: number | null;
}

export class SieStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SieStopped";
  }
}

export type SieEmbedResult = { vectors: number[][]; info: SieCallInfo };
export type SieRerankResult = { ranked: { id: string; score: number; rank: number }[]; info: SieCallInfo };

export class SieUnsure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SieUnsure";
  }
}

/** Everything lib/inbox needs from SIE. Tests pass a stand-in with recorded replies; the app passes `liveSie()`. */
export interface SieApi {
  /** Speech to text. */
  transcribe(model: string, audio: { data: Uint8Array; format: string }): Promise<{ text: string; info: SieCallInfo }>;
  /** A photo or screenshot to text (Markdown). */
  readImage(model: string, image: Uint8Array): Promise<{ text: string; info: SieCallInfo }>;
  /** One chat turn, answer as text (the caller parses it). */
  chat(model: string, system: string, user: string, maxTokens: number): Promise<{ text: string; info: SieCallInfo }>;
  /** A typed choice question: the probability of each option. */
  decide(model: string, text: string, question: string, options: Record<string, string>): Promise<{ probabilities: Record<string, number>; info: SieCallInfo }>;
  /** Named fields, as spans of the text. A field the model didn't find is left out. */
  fields(model: string, text: string, fields: Record<string, string>): Promise<{ values: Record<string, string>; info: SieCallInfo }>;
  /** Embed one or more texts into dense vectors. */
  embed(model: string, texts: string[], isQuery?: boolean): Promise<{ vectors: number[][]; info: SieCallInfo }>;
  /** Rerank candidate texts against a query. */
  rerank(model: string, query: string, items: { id: string; text: string }[], instruction?: string): Promise<{ ranked: { id: string; score: number; rank: number }[]; info: SieCallInfo }>;
  /** Personal details in a text (names, phone numbers, UPI IDs and emails), as labelled spans with their offsets. */
  findPersonal(model: string, text: string): Promise<{ spans: PersonalSpan[]; info: SieCallInfo }>;
  /**
   * A guard model's verdict on a reply about to go out ("Safe", "Unsafe" or "Controversial", with its categories),
   * judged as the answer to `request`.
   */
  guard(model: string, request: string, reply: string): Promise<{ verdict: GuardVerdict; categories: string[]; info: SieCallInfo }>;
}

export type GuardVerdict = "Safe" | "Unsafe" | "Controversial";

/**
 * Reads a generative guard's answer: "Safety: Unsafe\nCategories: Unethical Acts\nRefusal: No" (Qwen3Guard, live on
 * 7 Dec 2026). Null when it isn't in that shape.
 */
export function parseGuardAnswer(text: string): { verdict: GuardVerdict; categories: string[] } | null {
  const verdict = /Safety:\s*(Safe|Unsafe|Controversial)\b/i.exec(text)?.[1];
  if (!verdict) return null;
  const raw = /Categories:\s*([^\n]*)/i.exec(text)?.[1] ?? "";
  const categories = raw
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c && !/^none$/i.test(c));
  const normal = (verdict[0]!.toUpperCase() + verdict.slice(1).toLowerCase()) as GuardVerdict;
  return { verdict: normal, categories };
}

/** A personal detail the PII model found: "Ramesh Agarwal", label "person", characters 24 to 38. */
export interface PersonalSpan {
  text: string;
  label: string;
  score: number;
  start: number;
  end: number;
}

/** When the field model finds nothing, SIE Serverless answers HTTP 500 with this message (SIE cookbook). */
const NOTHING_FOUND = "without a valid conserved billing settlement";
const TIMEOUT_MS = 60_000;

export function isSieConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.SIE_API_KEY || env.SIE_BASE_URL);
}

function classify(error: unknown): Error {
  if (error instanceof SieStopped || error instanceof SieUnsure) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof InsufficientCreditsError || error instanceof SpendLimitError || error instanceof AccountInactiveError) {
    return new SieStopped(`SIE refused: ${message}`);
  }
  if (error instanceof RequestError && [401, 403, 404].includes(error.statusCode ?? 0)) return new SieStopped(`SIE refused: ${message}`);
  return new SieUnsure(message);
}

function credits(result: { request?: { creditsDebited?: number } } | undefined): number | null {
  const value = result?.request?.creditsDebited;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A model's text answer: SIE puts it in `data.text` for speech and in the first entity for OCR. */
function textOf(result: ExtractResult): string {
  const data = result.data as { text?: unknown } | undefined;
  if (typeof data?.text === "string") return data.text;
  return result.entities[0]?.text ?? "";
}

/** A field value as a plain string: the model may answer a string, a list of strings or `{ text }` objects. */
function spanOf(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (Array.isArray(value)) return value.map(spanOf).find((v) => v !== null) ?? null;
  if (value && typeof value === "object" && "text" in value) return spanOf((value as { text: unknown }).text);
  return null;
}

/** Mostly Urdu (Arabic) script: Whisper took a Hindi voice note for Urdu. */
export function inUrduScript(text: string): boolean {
  const arabic = (text.match(/[؀-ۿ]/g) ?? []).length;
  const devanagari = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  return arabic > 0 && arabic > devanagari;
}

export function liveSie(): SieApi {
  const env = getEnv();
  const client = new SIEClient(env.SIE_BASE_URL, { apiKey: env.SIE_API_KEY, timeoutMs: TIMEOUT_MS });

  async function timed<T>(model: string, call: () => Promise<T>, cost: (r: T) => number | null): Promise<{ result: T; info: SieCallInfo }> {
    const started = Date.now();
    try {
      const result = await call();
      return { result, info: { model, ms: Date.now() - started, credits: cost(result) } };
    } catch (error) {
      throw classify(error);
    }
  }

  return {
    async transcribe(model, audio) {
      const item = { audio: { data: audio.data, format: audio.format } };
      const { result, info } = await timed(model, () => client.extract(model, item), credits);
      const text = textOf(result).trim();
      if (!inUrduScript(text)) return { text, info };
      // Spoken Hindi and Urdu sound alike, and Whisper sometimes writes a Hindi voice note in Urdu script, which
      // code can't read amounts from (live, 11 Dec 2026). Asked again with the language set, it writes Devanagari.
      const again = await timed(model, () => client.extract(model, item, { adapterOptions: { language: "hi" } }), credits);
      const credit = info.credits === null && again.info.credits === null ? null : (info.credits ?? 0) + (again.info.credits ?? 0);
      return { text: textOf(again.result).trim(), info: { model, ms: info.ms + again.info.ms, credits: credit } };
    },

    async readImage(model, image) {
      const { result, info } = await timed(model, () => client.extract(model, { images: [image] }), credits);
      return { text: textOf(result).trim(), info };
    },

    async chat(model, system, user, maxTokens) {
      // The SDK's type doesn't list chat_template_kwargs, but SIE passes it to the model's template (tested live on
      // 2 Dec 2026): it turns off Qwen's thinking, which would spend time and credit before a one-line rewrite.
      const request: ChatCompletionRequest & { chat_template_kwargs: { enable_thinking: boolean } } = {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_completion_tokens: maxTokens,
        temperature: 0,
        chat_template_kwargs: { enable_thinking: false },
      };
      const { result, info } = await timed(model, () => client.chatCompletions(request), (r) => credits(r as { request?: { creditsDebited?: number } }));
      const text = result.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) throw new SieUnsure(`${model} gave no answer.`);
      return { text, info };
    },

    async guard(model, request, reply) {
      // As the guard's own chat template expects: the request as the user turn, the outgoing text as the reply.
      const { result, info } = await timed(
        model,
        () =>
          client.chatCompletions({
            model,
            messages: [
              { role: "user", content: request },
              { role: "assistant", content: reply },
            ],
            max_completion_tokens: 32,
            temperature: 0,
          }),
        (r) => credits(r as { request?: { creditsDebited?: number } }),
      );
      const parsed = parseGuardAnswer(String(result.choices?.[0]?.message?.content ?? ""));
      if (!parsed) throw new SieUnsure(`${model} gave no safety verdict.`);
      return { ...parsed, info };
    },

    async decide(model, text, question, options) {
      const { result, info } = await timed(
        model,
        () => client.extract(model, { text }, { outputSchema: { kind: { type: "choice", instructions: question, criteria: options } } }),
        credits,
      );
      const answer = (result.data as { kind?: { probabilities?: unknown } } | undefined)?.kind;
      const raw = answer?.probabilities;
      if (!raw || typeof raw !== "object") throw new SieUnsure(`${model} gave no probabilities.`);
      const probabilities: Record<string, number> = {};
      for (const label of Object.keys(options)) {
        const value = (raw as Record<string, unknown>)[label];
        if (typeof value !== "number" || value < 0 || value > 1) throw new SieUnsure(`${model} gave no probability from 0 to 1 for ${label}.`);
        probabilities[label] = value;
      }
      return { probabilities, info };
    },

    async findPersonal(model, text) {
      try {
        const { result, info } = await timed(model, () => client.extract(model, { text }), credits);
        const spans = result.entities.flatMap((e) =>
          typeof e.start === "number" && typeof e.end === "number" ? [{ text: e.text, label: e.label, score: e.score, start: e.start, end: e.end }] : [],
        );
        return { spans, info };
      } catch (error) {
        if (error instanceof SieUnsure && error.message.includes(NOTHING_FOUND)) return { spans: [], info: { model, ms: 0, credits: null } };
        throw error;
      }
    },

    async fields(model, text, fields) {
      const schema = { type: "object", properties: Object.fromEntries(Object.entries(fields).map(([name, description]) => [name, { type: "string", description }])) };
      try {
        const { result, info } = await timed(model, () => client.extract(model, { text }, { outputSchema: schema }), credits);
        const values: Record<string, string> = {};
        for (const name of Object.keys(fields)) {
          const span = spanOf((result.data ?? {})[name]);
          if (span) values[name] = span;
        }
        return { values, info };
      } catch (error) {
        if (error instanceof SieUnsure && error.message.includes(NOTHING_FOUND)) return { values: {}, info: { model, ms: 0, credits: null } };
        throw error;
      }
    },

    async embed(model, texts, isQuery) {
      if (texts.length === 0) return { vectors: [], info: { model, ms: 0, credits: null } };
      const items = texts.map((text) => ({ text }));
      const { result, info } = await timed(
        model,
        () => client.encode(model, items, { isQuery: isQuery ?? false }),
        (r) => {
          if (Array.isArray(r)) {
            let total = 0;
            let any = false;
            for (const e of r) {
              const c = credits(e as { request?: { creditsDebited?: number } });
              if (c !== null) { total += c; any = true; }
            }
            return any ? total : null;
          }
          return credits(r as { request?: { creditsDebited?: number } });
        },
      );
      const rows = Array.isArray(result) ? result : [result];
      const vectors = rows.map((r) => (r.dense ? Array.from(r.dense) : []));
      return { vectors, info };
    },

    async rerank(model, query, items, instruction) {
      if (items.length === 0) return { ranked: [], info: { model, ms: 0, credits: null } };
      const { result, info } = await timed(
        model,
        () => client.score(model, { text: query }, items.map((it) => ({ id: it.id, text: it.text })), { instruction }),
        (r) => credits(r as { request?: { creditsDebited?: number } }),
      );
      const ranked = (result.scores ?? []).map((s) => ({ id: s.itemId, score: s.score, rank: s.rank }));
      return { ranked, info };
    },
  };
}
