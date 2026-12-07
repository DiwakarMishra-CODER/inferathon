import { z } from "zod";

/**
 * The only place the app reads process.env (AGENTS.md section 9).
 * Every key is optional at parse time so the app still renders without a database
 * or AI key; code that needs a key calls `requireEnv`.
 */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DIRECT_URL: z.string().min(1).optional(),
  DEMO_TODAY: isoDate.default("2026-12-03"),
  APP_URL: z.string().url().default("http://localhost:3000"),

  /** Signs the simulated UPI provider's payment callbacks (lib/upi). Required in production; a dev key is used otherwise. */
  UPI_CALLBACK_SECRET: z.string().min(16).optional(),

  /** Superlinked Inference Engine (lib/sie): a key for SIE Serverless (US region), or the URL of your own SIE server. */
  SIE_API_KEY: z.string().min(1).optional(),
  SIE_BASE_URL: z.string().url().optional(),
  /** The SIE chat model tmrw writes and answers with (lib/ai/model.ts); "off" uses Gemini only. */
  SIE_CHAT_MODEL: z.string().min(1).optional(),

  /**
   * Real WhatsApp (lib/whatsapp): Meta's WhatsApp Cloud API sends messages that reach the shop's number
   * to /api/whatsapp/webhook. All four are needed; without them the feature is off and forwarding still works.
   */
  WHATSAPP_NUMBER: z.string().regex(/^\+?[\d\s-]{8,20}$/, "A phone number, e.g. +1 555 010 0000").optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(8).optional(),
  WHATSAPP_APP_SECRET: z.string().min(16).optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),

  /**
   * WhatsApp through Twilio's sandbox instead (no business verification): Twilio posts to /api/whatsapp/twilio.
   * When the SID and token are set, Twilio is used and the Meta keys are ignored.
   */
  TWILIO_ACCOUNT_SID: z.string().regex(/^AC[0-9a-f]{32}$/, "Twilio's Account SID, AC followed by 32 characters").optional(),
  TWILIO_AUTH_TOKEN: z.string().min(16).optional(),
  /** The sandbox number messages go to, as Twilio writes it: whatsapp:+14155238886. */
  TWILIO_WHATSAPP_FROM: z.string().regex(/^whatsapp:\+\d{8,15}$/).optional(),
  /** The phrase a phone sends first to join the sandbox ("join happy-tiger"), shown on /inbox. */
  TWILIO_SANDBOX_JOIN: z.string().min(4).max(60).optional(),

  /** Secret for protecting the cron monitor endpoint. */
  CRON_SECRET: z.string().min(1).optional(),

  /** Set by Next.js and Node. */
  NODE_ENV: z.enum(["development", "production", "test"]).optional(),

  /** One model id, or several separated by commas (tried in that order when one is out of quota). */
  AI_MODEL: z.string().min(1).optional(),
  /** The app's own budget per key and model, kept under Google's free limits (aistudio.google.com/rate-limit). */
  AI_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(8),
  AI_MAX_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(200),
  /** One Gemini key, or several separated by commas: requests are shared between them. */
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Treat empty strings in .env as "not set". */
function cleaned(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== "") out[key] = value.trim();
  }
  return out;
}

export function getEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(cleaned(source));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment variables: ${problems}`);
  }
  return parsed.data;
}

export function requireEnv<K extends keyof Env>(key: K): NonNullable<Env[K]> {
  const value = getEnv()[key];
  if (value === undefined || value === null) {
    throw new Error(`${String(key)} is not set. Add it to .env (see .env.example).`);
  }
  return value as NonNullable<Env[K]>;
}
