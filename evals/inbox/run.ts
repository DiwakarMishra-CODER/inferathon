/**
 * The accuracy test: runs our inbox agent (live SIE), plain Gemini, and our agent's pipeline with Gemini standing in
 * for the SIE models ("checks") on a test set, and scores each against its answers. See evals/inbox/README.md.
 *
 *   npm run accuracy                          the practice set, all three readers
 *   npm run accuracy -- --set <name>          another set (evals/inbox/<name>.json)
 *   npm run accuracy -- --only agent          one reader (agent, gemini or checks); the others' saved answers are kept
 *   npm run accuracy -- --cases a,b           only these messages; the rest are kept from the last run
 *   npm run accuracy -- --rescore             no models: score the saved answers again (after fixing an answer)
 *
 * Runs on the demo shop in memory, never a database. Reads only the SIE and Gemini keys from .env. Costs about
 * $0.02 of SIE credit and 41 Gemini requests for 41 messages: run it once per change, not in a loop.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parse as parseDotenv } from "dotenv";
import type { InboxInput } from "@/lib/inbox";
import type { SieApi } from "@/lib/sie";
import type { BaselineMessage } from "./baseline";
import type { AgentRecord, GeminiRecord, RunResults } from "./report";
import { testSetSchema, type TestCase, type TestSet } from "./score";

const ROOT = process.cwd();
const HERE = path.join(ROOT, "evals", "inbox");
const KEYS = ["SIE_API_KEY", "SIE_BASE_URL", "AI_MODEL", "GOOGLE_GENERATIVE_AI_API_KEY", "AI_MAX_REQUESTS_PER_MINUTE", "AI_MAX_REQUESTS_PER_DAY"];

/** Only the reading models' keys, never the database's: the test must not touch a real shop. */
function loadKeys(): void {
  const file = path.join(ROOT, ".env");
  if (existsSync(file)) {
    const all = parseDotenv(readFileSync(file));
    for (const key of KEYS) if (all[key] && !process.env[key]) process.env[key] = all[key];
  }
  delete process.env.DATABASE_URL;
  delete process.env.DIRECT_URL;
}

function loadSet(name: string): TestSet {
  const file = path.join(HERE, `${name}.json`);
  if (!existsSync(file)) throw new Error(`No test set at ${path.relative(ROOT, file)}.`);
  const parsed = testSetSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(`${name}.json: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
}

const fileBytes = (relative: string) => new Uint8Array(readFileSync(path.join(ROOT, relative)));
const extension = (file: string) => path.extname(file).slice(1).toLowerCase();
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const AUDIO_TYPES: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg", m4a: "audio/mp4" };

function agentInput(c: TestCase): InboxInput {
  return {
    sender: c.sender,
    text: c.text,
    image: c.image ? fileBytes(c.image) : undefined,
    audio: c.audio ? { data: fileBytes(c.audio), format: extension(c.audio) === "opus" ? "ogg" : extension(c.audio) } : undefined,
  };
}

function baselineInput(c: TestCase): BaselineMessage {
  return {
    sender: c.sender,
    text: c.text,
    image: c.image ? { data: fileBytes(c.image), mediaType: IMAGE_TYPES[extension(c.image)] ?? "image/png" } : undefined,
    audio: c.audio ? { data: fileBytes(c.audio), mediaType: AUDIO_TYPES[extension(c.audio)] ?? "audio/wav" } : undefined,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { set: { type: "string", default: "practice" }, only: { type: "string" }, cases: { type: "string" }, rescore: { type: "boolean", default: false } },
  });
  if (values.only && !["agent", "gemini", "checks"].includes(values.only)) throw new Error('--only takes "agent", "gemini" or "checks".');
  loadKeys();
  const set = loadSet(values.set);
  process.env.DEMO_TODAY = set.today;

  // Loaded after the keys, so every module sees them.
  const { buildDemoSeed } = await import("@/lib/demo");
  const { demoInboxContext, readMessage, INBOX_MODELS } = await import("@/lib/inbox");
  const { isSieConfigured, liveSie, SieStopped } = await import("@/lib/sie");
  const { getGeminiLanguageModel, getGeminiModelId } = await import("@/lib/ai");
  const { getEnv } = await import("@/lib/shared/env");
  const { addDays } = await import("@/lib/shared/dates");
  const { realNow } = await import("@/lib/shared/clock");
  const { answerFromAgent } = await import("./score");
  const { plainGeminiAnswer, shopRecords } = await import("./baseline");
  const { geminiAsSie } = await import("./gemini-sie");
  const { buildReport, describeAnswer, scoreRun } = await import("./report");

  const ctx = demoInboxContext();
  if (ctx.today !== set.today) throw new Error(`The demo shop's today is ${ctx.today}, but ${values.set}.json was written for ${set.today}.`);

  const resultsDir = path.join(HERE, "results");
  const resultsFile = path.join(resultsDir, `${set.name}.json`);
  const ids = new Set(set.cases.map((c) => c.id));
  const kept = (byCase: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(byCase ?? {}).filter(([id]) => ids.has(id)));
  const previous: Partial<RunResults> = existsSync(resultsFile) ? (JSON.parse(readFileSync(resultsFile, "utf8")) as RunResults) : {};
  const results: RunResults = {
    set: set.name,
    today: set.today,
    ranOn: (values.rescore || values.only === "checks") && previous.ranOn ? previous.ranOn : realNow().toISOString().slice(0, 10),
    agent: { models: { ...INBOX_MODELS }, byCase: kept(previous.agent?.byCase) as Record<string, AgentRecord> },
    gemini: { model: previous.gemini?.model ?? null, ranOn: previous.gemini?.ranOn ?? previous.ranOn, byCase: kept(previous.gemini?.byCase) as Record<string, GeminiRecord> },
    ...(previous.checks ? { checks: { model: previous.checks.model, ranOn: previous.checks.ranOn, byCase: kept(previous.checks.byCase) as Record<string, AgentRecord> } } : {}),
  };
  const save = () => {
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
    const report = buildReport(set, results, scoreRun(set, results));
    writeFileSync(path.join(resultsDir, `${set.name}.md`), report);
    return report;
  };

  const only = values.cases ? new Set(values.cases.split(",").map((s) => s.trim())) : null;
  for (const id of only ?? []) if (!ids.has(id)) throw new Error(`No message "${id}" in ${values.set}.json.`);
  const chosen = set.cases.filter((c) => !only || only.has(c.id));

  /** Our agent's pipeline on every chosen message, with `sie` reading: live SIE, or Gemini standing in for it. */
  const runPipeline = async (label: string, sie: SieApi, byCase: Record<string, AgentRecord>) => {
    for (const [i, c] of chosen.entries()) {
      const started = Date.now();
      try {
        const r = await readMessage(agentInput(c), sie, ctx);
        const answer = answerFromAgent(r);
        byCase[c.id] = {
          answer,
          questions: r.questions,
          english: r.english,
          confidence: r.confidence,
          trace: r.trace.map((s) => `${s.step}${s.model ? ` (${s.model})` : ""}: ${s.title}. ${s.detail}`),
          ms: Date.now() - started,
          credits: r.totalCredits,
        };
        console.log(`${label} ${i + 1}/${chosen.length} ${c.id}: ${describeAnswer(answer, null).replace(/^right: /, "")}`);
      } catch (error) {
        if (error instanceof SieStopped) {
          save();
          throw new Error(`SIE stopped the run (${error.message}). Answers so far are saved.`);
        }
        byCase[c.id] = { answer: null, error: message(error), questions: [], english: null, confidence: null, trace: [], ms: Date.now() - started, credits: 0 };
        console.log(`${label} ${i + 1}/${chosen.length} ${c.id}: error, ${message(error)}`);
      }
    }
    save();
  };

  if (!values.rescore && (!values.only || values.only === "agent")) {
    if (!isSieConfigured()) throw new Error("SIE_API_KEY isn't set in .env, so the agent can't run.");
    await runPipeline("agent ", liveSie(), results.agent.byCase);
  }

  if (!values.rescore && (!values.only || values.only === "checks")) {
    const model = getGeminiLanguageModel();
    if (!model) throw new Error("AI_MODEL or GOOGLE_GENERATIVE_AI_API_KEY isn't set in .env, so Gemini can't stand in for SIE.");
    const modelId = getGeminiModelId();
    results.checks = { model: modelId, ranOn: realNow().toISOString().slice(0, 10), byCase: results.checks?.byCase ?? {} };
    // Spaced like the plain Gemini run below, under the app's own Gemini budget per minute.
    const gap = Math.ceil(60_000 / getEnv().AI_MAX_REQUESTS_PER_MINUTE) + 500;
    await runPipeline("checks", geminiAsSie(model, modelId ?? "gemini", gap), results.checks.byCase);
  }

  if (!values.rescore && (!values.only || values.only === "gemini")) {
    const model = getGeminiLanguageModel();
    if (!model) throw new Error("AI_MODEL or GOOGLE_GENERATIVE_AI_API_KEY isn't set in .env, so plain Gemini can't run.");
    results.gemini.model = getGeminiModelId();
    results.gemini.ranOn = results.ranOn;
    const seed = buildDemoSeed("st_preview", ctx.today, "run_preview");
    const names = new Map(seed.customers.map((c) => [c.id, c.name]));
    const since = addDays(ctx.today, -7);
    const receipts = seed.orders
      .filter((o) => o.status === "PAID" && o.utr && o.placedOn >= since)
      .map((o) => ({ utr: o.utr!, amountCents: o.totalCents, customerName: names.get(o.customerId) ?? "A customer", orderNumber: o.number, paidOn: o.placedOn }));
    const records = shopRecords(ctx, receipts);
    // Stays under the app's own Gemini budget per minute (lib/ai/model.ts), itself under Google's free limits.
    const gap = Math.ceil(60_000 / getEnv().AI_MAX_REQUESTS_PER_MINUTE) + 500;
    for (const [i, c] of chosen.entries()) {
      if (i > 0) await wait(gap);
      let record: GeminiRecord | null = null;
      for (let attempt = 1; attempt <= 2 && !record; attempt++) {
        try {
          const reply = await plainGeminiAnswer(model, records, baselineInput(c));
          record = { answer: reply.answer, question: reply.question, ms: reply.ms, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens };
        } catch (error) {
          const busy = /quota|rate|budget|429|exhausted|overloaded|503/i.test(message(error));
          if (attempt === 1 && busy) {
            console.log(`gemini ${c.id}: busy (${message(error).slice(0, 80)}), trying once more in 60 s`);
            await wait(60_000);
          } else {
            record = { answer: null, error: message(error), question: null, ms: 0, inputTokens: null, outputTokens: null };
          }
        }
      }
      results.gemini.byCase[c.id] = record!;
      console.log(`gemini ${i + 1}/${chosen.length} ${c.id}: ${record!.answer ? describeAnswer(record!.answer, null).replace(/^right: /, "") : `error, ${record!.error}`}`);
    }
  }

  const report = save();
  const headline = report.split("\n## Every message")[0]!;
  console.log(`\n${headline}\nSaved ${path.relative(ROOT, resultsFile)} and ${set.name}.md.`);
}

main().catch((error: unknown) => {
  console.error(message(error));
  process.exitCode = 1;
});
