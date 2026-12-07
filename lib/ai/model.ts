/**
 * The ONE file with AI provider setup (AGENTS.md section 5).
 * No other file imports a provider package (ESLint enforces it).
 *
 * First choice: a chat model on Superlinked SIE (default deepseek-ai/DeepSeek-V4.1-Flash-1017), through SIE's
 * OpenAI-compatible chat endpoint (`@ai-sdk/openai-compatible`), whenever SIE is set up. It runs on SIE credit with no
 * daily cap, takes tools and JSON schemas, and answered Ask's tool call in 1.4 s (live, 7 Dec 2026). If it fails for
 * any reason (a model still waking, SIE busy), the same request goes to Gemini. Set SIE_CHAT_MODEL=off to use Gemini
 * only, or to another SIE model id.
 *
 * Backup, and the accuracy test's "plain Gemini" baseline: Gemini through the AI SDK (`@ai-sdk/google`). From the
 * environment:
 *   AI_MODEL                       one model id, or several separated by commas, tried in that order.
 *                                  Default (.env.example): gemini-3.5-flash-lite, the free model with the most room.
 *   GOOGLE_GENERATIVE_AI_API_KEY   one key, or several separated by commas; requests are shared between them.
 *   AI_MAX_REQUESTS_PER_MINUTE / AI_MAX_REQUESTS_PER_DAY
 *                                  the app's own budget per key and model (default 8 and 200), kept under Google's
 *                                  free limits. Over budget, every AI feature uses its plain fallback.
 * See pool.ts for how keys are shared and rested.
 *
 * To switch to OpenRouter, edit only this file: build the slots with
 *   createOpenRouter({ apiKey })(modelId)   (from "@openrouter/ai-sdk-provider")
 * instead of createGoogle, reading OPENROUTER_API_KEY. AI_MODEL is then an OpenRouter id, e.g. "google/gemini-3.5-flash-lite".
 */
import { createGoogle } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel } from "ai";
import { getEnv } from "@/lib/shared/env";
import { createPool, rotatingModel } from "./pool";

const list = (value: string | undefined) => (value ?? "").split(",").map((v) => v.trim()).filter(Boolean);

const SIE_CHAT_DEFAULT = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
/** SIE has no daily cap, only four requests at a time per account: generous, but not unlimited. */
const SIE_LIMITS = { perMinute: 60, perDay: 5_000 };

/** The SIE chat model tmrw writes with, or null when SIE isn't set up or SIE_CHAT_MODEL is "off". */
export function getSieChatModelId(): string | null {
  const env = getEnv();
  if (!env.SIE_API_KEY && !env.SIE_BASE_URL) return null;
  const id = env.SIE_CHAT_MODEL?.trim() || SIE_CHAT_DEFAULT;
  return id.toLowerCase() === "off" ? null : id;
}

/** The plain Gemini model id (the accuracy test's baseline), or null without a Gemini key. */
export function getGeminiModelId(): string | null {
  const env = getEnv();
  const models = list(env.AI_MODEL);
  return models.length > 0 && list(env.GOOGLE_GENERATIVE_AI_API_KEY).length > 0 ? models[0]! : null;
}

/** The model that answers first, or null when no AI is set up (the app must still work). */
export function getModelId(): string | null {
  return getSieChatModelId() ?? getGeminiModelId();
}

export function isAiConfigured(): boolean {
  return getModelId() !== null;
}

/**
 * Gemini 3 and later "think" before answering by default, which took 11-16 s per reply and ran past the app's time
 * limits. tmrw's AI only words and explains numbers code already calculated, so it needs the least thinking.
 * Gemini 3+ takes a thinking level; 2.5 Flash models take a budget (0 = off). Other models are left as they are.
 */
function thinkingFor(modelId: string): { thinkingLevel: "minimal" } | { thinkingBudget: 0 } | null {
  const version = /^gemini-(\d+(?:\.\d+)?)/.exec(modelId)?.[1];
  if (!version) return null;
  if (Number(version) >= 3) return { thinkingLevel: "minimal" };
  if (version === "2.5" && modelId.includes("flash")) return { thinkingBudget: 0 };
  return null;
}

function quick<M extends Parameters<typeof wrapLanguageModel>[0]["model"]>(model: M, modelId: string) {
  const thinkingConfig = thinkingFor(modelId);
  if (!thinkingConfig) return model;
  return wrapLanguageModel({ model, middleware: defaultSettingsMiddleware({ settings: { providerOptions: { google: { thinkingConfig } } } }) });
}

/** SIE's chat model through its OpenAI-compatible endpoint. DeepSeek "thinks" by default; off, like Gemini's. */
function sieChatModel(modelId: string) {
  const env = getEnv();
  const baseURL = `${(env.SIE_BASE_URL ?? "https://api.superlinked.com").replace(/\/$/, "")}/v1`;
  const provider = createOpenAICompatible({ name: "sie", baseURL, apiKey: env.SIE_API_KEY, supportsStructuredOutputs: true });
  const model = provider.chatModel(modelId);
  if (!/deepseek/i.test(modelId)) return model;
  return wrapLanguageModel({ model, middleware: defaultSettingsMiddleware({ settings: { providerOptions: { sie: { reasoningEffort: "none" } } } }) });
}

type Slot = { id: string; model: Parameters<typeof rotatingModel>[0][number]["model"]; moveOnAnyError?: boolean };

function geminiSlots(): Slot[] {
  const env = getEnv();
  const models = list(env.AI_MODEL);
  const keys = list(env.GOOGLE_GENERATIVE_AI_API_KEY);
  // Model first, then key: every key's quota for the first model is used before falling back to the next model.
  return models.flatMap((modelId) => keys.map((apiKey, i) => ({ id: `${modelId}#key${i + 1}`, model: quick(createGoogle({ apiKey })(modelId), modelId) })));
}

const cache = globalThis as unknown as { nevershortModel?: { signature: string; model: LanguageModel }; geminiModel?: { signature: string; model: LanguageModel } };

function signatureOf(sieId: string | null): string {
  const env = getEnv();
  return JSON.stringify([sieId, list(env.AI_MODEL), list(env.GOOGLE_GENERATIVE_AI_API_KEY).map((k) => k.slice(-6)), env.AI_MAX_REQUESTS_PER_MINUTE, env.AI_MAX_REQUESTS_PER_DAY]);
}

function pooled(slots: Slot[]): LanguageModel {
  const env = getEnv();
  const gemini = { perMinute: env.AI_MAX_REQUESTS_PER_MINUTE, perDay: env.AI_MAX_REQUESTS_PER_DAY };
  const pool = createPool(
    slots.map((s) => s.id),
    (id) => (id.startsWith("sie:") ? SIE_LIMITS : gemini),
  );
  return rotatingModel(slots, pool);
}

/**
 * The model every AI feature uses: SIE's chat model first, then Gemini's keys and models, each within its budget.
 * Null when no AI is set up. Rebuilt only when the settings change, so the budget counts survive between requests.
 */
export function getLanguageModel(): LanguageModel | null {
  const sieId = getSieChatModelId();
  const slots: Slot[] = [...(sieId ? [{ id: `sie:${sieId}#sie`, model: sieChatModel(sieId), moveOnAnyError: true }] : []), ...geminiSlots()];
  if (slots.length === 0) return null;
  const signature = signatureOf(sieId);
  if (cache.nevershortModel?.signature === signature) return cache.nevershortModel.model;
  const model = pooled(slots);
  cache.nevershortModel = { signature, model };
  return model;
}

/** Gemini alone: the accuracy test compares the inbox agent against plain Gemini (evals/inbox). */
export function getGeminiLanguageModel(): LanguageModel | null {
  const slots = geminiSlots();
  if (slots.length === 0) return null;
  const signature = signatureOf(null);
  if (cache.geminiModel?.signature === signature) return cache.geminiModel.model;
  const model = pooled(slots);
  cache.geminiModel = { signature, model };
  return model;
}
