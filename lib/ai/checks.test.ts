import { describe, expect, it } from "vitest";
import { allowedFrom, problemWith } from "./checks";

describe("checking AI text", () => {
  const allowed = allowedFrom([{ day: "Thu 10 Dec", shortBy: "₹7,000", ready: "₹88,000", bhatti: "₹1,20,000" }], [60_073_74]);
  it("accepts numbers that were given, in any of the usual ways of writing them", () => {
    expect(problemWith("On Thu 10 Dec you're ₹7,000 short, with ₹88,000 ready.", allowed)).toBeNull();
    expect(problemWith("Monday ends at ₹60,074, exactly ₹60,073.74.", allowed)).toBeNull();
    expect(problemWith("That's ₹88000, and the bhatti is ₹120,000.", allowed)).toBeNull();
    expect(problemWith("Abhi ₹7,000 kam padenge.", allowed)).toBeNull();
  });
  it("rejects new numbers, exclamation marks, emoji and banned words", () => {
    expect(problemWith("You'll have ₹95,000.", allowed)).toContain("₹95,000");
    expect(problemWith("The shortBy of ₹7,000 is too much.", allowed)).toContain("shortBy");
    expect(problemWith("The above_minimum is ₹88,000.", allowed)).toContain("above_minimum");
    expect(problemWith("Thu 10 Dec is ₹7,000 short!", allowed)).toBe("exclamation mark");
    expect(problemWith("All good on Thu 10 Dec 🎉", allowed)).toBe("emoji");
    expect(problemWith("Unlock your cash on Thu 10 Dec.", allowed)).toContain("unlock");
    expect(problemWith("  ", allowed)).toBe("empty");
    expect(problemWith("Namaste Doodhwala ji ji, Thu 10 Dec is ₹7,000 short.", allowed)).toContain("ji ji");
    expect(problemWith("Namaste Lakshmi ji, ji haan, Thu 10 Dec.", allowed)).toBeNull();
  });
});
