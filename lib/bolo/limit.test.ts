import { beforeEach, describe, expect, it } from "vitest";
import { allowBoloTranscription, allowBoloTranscriptionByIp, resetBoloLimitsForTests } from "./limit";

describe("the per-visitor Bolo transcription limit", () => {
  beforeEach(() => resetBoloLimitsForTests());

  it("allows 8 recordings in 10 minutes, then refuses until the window passes", () => {
    const t = 1_000_000;
    for (let i = 0; i < 8; i++) expect(allowBoloTranscription("st_a", t + i)).toBe(true);
    expect(allowBoloTranscription("st_a", t + 10)).toBe(false);
    expect(allowBoloTranscription("st_b", t + 10)).toBe(true);
    expect(allowBoloTranscription("st_a", t + 10 * 60 * 1000 + 20)).toBe(true);
  });

  it("allows 40 recordings a day, then refuses until the day passes", () => {
    const t = 1_000_000;
    for (let i = 0; i < 40; i++) expect(allowBoloTranscription("st_a", t + i * 20 * 60 * 1000)).toBe(true);
    const afterEight = t + 40 * 20 * 60 * 1000;
    expect(allowBoloTranscription("st_a", afterEight)).toBe(false);
    expect(allowBoloTranscription("st_a", t + 24 * 60 * 60 * 1000 + 1)).toBe(true);
  });

  it("bounds one IP even when the visitor cookie rotates, and bounds everyone globally", () => {
    const t = 1_000_000;
    // 20 recordings from one IP in 10 minutes, however many cookies it mints.
    for (let i = 0; i < 20; i++) expect(allowBoloTranscriptionByIp("203.0.113.7", t + i)).toBe(true);
    expect(allowBoloTranscriptionByIp("203.0.113.7", t + 30)).toBe(false);
    expect(allowBoloTranscriptionByIp("198.51.100.9", t + 30)).toBe(true);
    // The global bucket: 120 in 10 minutes across all IPs.
    resetBoloLimitsForTests();
    for (let i = 0; i < 120; i++) expect(allowBoloTranscriptionByIp(`ip-${i}`, t + i)).toBe(true);
    expect(allowBoloTranscriptionByIp("ip-new", t + 200)).toBe(false);
    expect(allowBoloTranscriptionByIp("ip-new", t + 10 * 60 * 1000 + 200)).toBe(true);
  });

  it("reset clears the counts", () => {
    const t = 1_000_000;
    for (let i = 0; i < 8; i++) allowBoloTranscription("st_a", t + i);
    expect(allowBoloTranscription("st_a", t + 10)).toBe(false);
    resetBoloLimitsForTests();
    expect(allowBoloTranscription("st_a", t + 10)).toBe(true);
  });
});
