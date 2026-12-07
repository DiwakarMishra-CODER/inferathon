import { describe, expect, it } from "vitest";
import type { SieApi } from "@/lib/sie";
import { silentWav, warmModels } from "./warm";

function sieRecording(failing: string[] = []) {
  const called: string[] = [];
  let running = 0;
  let most = 0;
  const call = (model: string) => {
    called.push(model);
    running++;
    most = Math.max(most, running);
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        running--;
        if (failing.includes(model)) reject(new Error("model still loading"));
        else resolve({});
      }, 5),
    );
  };
  const sie = new Proxy({}, { get: () => (model: string) => call(model) }) as unknown as SieApi;
  return { sie, called, most: () => most };
}

describe("warmModels", () => {
  it("wakes every model tmrw uses, three at a time", async () => {
    const s = sieRecording();
    const results = await warmModels(s.sie);
    expect(s.called.sort()).toEqual(
      [
        "openai/whisper-large-v3-turbo",
        "lightonai/LightOnOCR-3-4B",
        "Qwen/Qwen3.5-4B",
        "fastino/GLiNER2.5-Decide",
        "fastino/gliner2-large-v1",
        "Qwen/Qwen3-Reranker-0.6B",
        "Qwen/Qwen3-Embedding-0.6B",
        "superlinked/pii-redact",
        "Qwen/Qwen3Guard-Gen-4B",
      ].sort(),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(s.most()).toBeLessThanOrEqual(3);
  });

  it("reports a model that failed to answer instead of throwing", async () => {
    const s = sieRecording(["lightonai/LightOnOCR-3-4B"]);
    const results = await warmModels(s.sie);
    expect(results.find((r) => r.model === "lightonai/LightOnOCR-3-4B")).toMatchObject({ ok: false, note: "model still loading" });
    expect(results.filter((r) => r.ok)).toHaveLength(8);
  });

  it("makes a valid half-second WAV", () => {
    const wav = silentWav();
    expect(Buffer.from(wav.slice(0, 4)).toString()).toBe("RIFF");
    expect(Buffer.from(wav.slice(8, 12)).toString()).toBe("WAVE");
    expect(wav.length).toBe(44 + 16_000);
  });
});
