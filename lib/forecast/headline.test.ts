import { describe, expect, it } from "vitest";
import { buildHeadline } from "./headline";
import { forecastFrom, inputFromRows } from "./engine";
import { demoScenarioRows, type DemoScenario } from "./load";

const TODAY = "2026-12-03";
const forecast = (scenario: DemoScenario = {}) => forecastFrom(inputFromRows(demoScenarioRows("st_h", TODAY, scenario), "st_h", TODAY));

describe("buildHeadline", () => {
  it("reads the story's opening sentence word for word", () => {
    expect(buildHeadline(forecast())).toEqual({
      text: "Clear until Wednesday. On Thu 10 Dec you'll be ₹7,000 short: the milk bill and rent land the same day.",
      tone: "short",
    });
  });

  it("says clear once Shubh Vivah Caterers pay, and names the big day", () => {
    const h = buildHeadline(forecast({ recovered: true }));
    expect(h.tone).toBe("covered");
    expect(h.text).toBe("Clear for the next 30 days. Thu 10 Dec is covered too, when rent and the milk bill go out.");
  });

  it("speaks about today when today is the short day", () => {
    expect(buildHeadline({ ...forecast(), asOf: "2026-12-10" }).text).toBe("Today you're ₹7,000 short: the milk bill and rent land the same day.");
  });
});
