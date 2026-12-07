import { describe, expect, it, vi } from "vitest";
import type { ChatAnswer } from "@/types";
import {
  answerBoloQuestionText,
  boloUnknownNameClarification,
  combinedReceivedCents,
  isActionCommand,
  outstandingCentsForOrder,
  type BoloFacts,
} from "./answer";

const FACTS: BoloFacts = {
  today: "2026-12-03",
  owed: [{ customerName: "Shubh Vivah Caterers", amountCents: 48_000_00, dueOn: "2026-12-01", orderNumber: 1090 }],
  customerNames: ["Shubh Vivah Caterers", "Sunita Sharma", "Kavita Jain"],
  supplierNames: ["Doodhwala Dairy", "Ghee Shakkar Traders"],
};

const GUARD_ANSWER =
  "I can't send messages or move money from Bolo. Open the supplier or customer in the app and use the confirm screen there - the Margin Guard checks every money action before it happens.";

function delegateSpy() {
  return vi.fn(async (q: string): Promise<ChatAnswer> => ({
    question: q,
    answer: "answered by the delegate",
    facts: [],
    toolsUsed: ["delegate"],
    source: "ai",
  }));
}

describe("isActionCommand", () => {
  it("recognises execute-this instructions in English and Hinglish", () => {
    const commands = [
      "Send a reminder to Shubh Vivah",
      "Send the payment now",
      "Pay him now",
      "Transfer ₹10,000 to Mohan",
      "Bhej do message",
      "Shubh ko reminder bhej do",
      "Mohan ko transfer kar do",
      "Message bhej do",
      "Kar do transfer",
      "Doodhwala ko ₹60,000 de do",
      "WhatsApp kar do Shubh ko",
      "शुभ को पैसे भेज दो",
      "मोहन को ट्रांसफर कर दो",
    ];
    expect(commands.map(isActionCommand)).toEqual(commands.map(() => true));
  });

  it("does not treat reading questions as commands", () => {
    const questions = [
      "Doodh wale ko payment dene ke liye mere paas paise hain?",
      "Can I pay the supplier on Monday?",
      "How much do I usually pay Doodhwala Dairy?",
      "Kya main kal payment kar sakta hoon?",
      "Mera balance kitna hai?",
      "Pay day kab hai?",
      "Remind me when rent is due",
      "Mummy ka balance kitna hai?",
    ];
    expect(questions.map(isActionCommand)).toEqual(questions.map(() => false));
  });
});

describe("outstandingCentsForOrder", () => {
  it("is the whole total when nothing was received", () => {
    expect(outstandingCentsForOrder({ totalCents: 48_000_00 })).toBe(48_000_00);
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: null, status: "ABANDONED" })).toBe(48_000_00);
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 0, status: "PENDING" })).toBe(48_000_00);
  });

  it("subtracts a verified partial receipt: 48,000 total, 25,000 received, 23,000 outstanding", () => {
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 25_000_00, status: "ABANDONED" })).toBe(23_000_00);
  });

  it("treats a PARTIALLY_PAID order as still owing its remainder, not its whole total", () => {
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 25_000_00, status: "PARTIALLY_PAID" })).toBe(23_000_00);
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 0, status: "PARTIALLY_PAID" })).toBe(48_000_00);
  });

  it("never goes below zero and ignores negative receipts", () => {
    expect(outstandingCentsForOrder({ totalCents: 1_000_00, receivedCents: 2_500_00, status: "FAILED" })).toBe(0);
    expect(outstandingCentsForOrder({ totalCents: 1_000_00, receivedCents: -500_00, status: "FAILED" })).toBe(1_000_00);
  });

  it("settled orders owe nothing even when a received amount is smaller than the total", () => {
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 25_000_00, status: "PAID" })).toBe(0);
    expect(outstandingCentsForOrder({ totalCents: 48_000_00, receivedCents: 25_000_00, status: "REFUNDED" })).toBe(0);
  });
});

describe("combinedReceivedCents", () => {
  it("credits the largest single record, never the sum of records of the same receipt", () => {
    // One payment recorded as an allocation, a ledger sale and a cumulative netCents is received once.
    expect(combinedReceivedCents([25_000_00, 25_000_00, 25_000_00])).toBe(25_000_00);
    expect(combinedReceivedCents([undefined, 10_000_00, null])).toBe(10_000_00);
    expect(combinedReceivedCents([])).toBe(0);
    expect(combinedReceivedCents([null, undefined])).toBe(0);
  });
});

const PARTIAL_FACTS: BoloFacts = {
  today: "2026-12-03",
  owed: [{ customerName: "Shubh Vivah Caterers", amountCents: 23_000_00, totalCents: 48_000_00, receivedCents: 25_000_00, dueOn: "2026-12-01", orderNumber: 1090 }],
  customerNames: ["Shubh Vivah Caterers", "Sunita Sharma", "Kavita Jain"],
  supplierNames: ["Doodhwala Dairy", "Ghee Shakkar Traders"],
};

describe("answerBoloQuestionText", () => {
  it("refuses an English action command without calling the delegate", async () => {
    const delegate = delegateSpy();
    const answer = await answerBoloQuestionText("Send a reminder to Shubh Vivah", FACTS, delegate);
    expect(answer).toEqual({
      question: "Send a reminder to Shubh Vivah",
      answer: GUARD_ANSWER,
      facts: [],
      toolsUsed: [],
      source: "fallback",
    });
    expect(delegate).not.toHaveBeenCalled();
  });

  it("refuses a Hinglish action command without calling the delegate", async () => {
    const delegate = delegateSpy();
    const answer = await answerBoloQuestionText("Shubh ko reminder bhej do", FACTS, delegate);
    expect(answer.answer).toBe(GUARD_ANSWER);
    expect(answer.source).toBe("fallback");
    expect(delegate).not.toHaveBeenCalled();
  });

  it("passes a reading question about paying a supplier to the delegate", async () => {
    const delegate = delegateSpy();
    const question = "Doodh wale ko payment dene ke liye mere paas paise hain?";
    const answer = await answerBoloQuestionText(question, FACTS, delegate);
    expect(delegate).toHaveBeenCalledWith(question);
    expect(answer.answer).toBe("answered by the delegate");
  });

  it("answers what a customer owes from code-built facts, by full name and by first name", async () => {
    const delegate = delegateSpy();
    for (const question of ["Shubh Vivah ka kitna pending hai?", "Shubh ka kitna pending hai?"]) {
      const answer = await answerBoloQuestionText(question, FACTS, delegate);
      expect(answer).toEqual({
        question,
        answer: "Shubh Vivah Caterers owes ₹48,000, due Tue 1 Dec.",
        facts: [{ label: "Shubh Vivah Caterers owes", cents: 48_000_00, date: "2026-12-01" }],
        toolsUsed: ["boloOwed"],
        source: "fallback",
      });
    }
    expect(delegate).not.toHaveBeenCalled();
  });

  it("sums several orders for the same customer and says across how many", async () => {
    const delegate = delegateSpy();
    const facts: BoloFacts = {
      ...FACTS,
      owed: [
        { customerName: "Shubh Vivah Caterers", amountCents: 48_000_00, dueOn: "2026-12-01", orderNumber: 1090 },
        { customerName: "Shubh Vivah Caterers", amountCents: 2_000_00, dueOn: "2026-12-05", orderNumber: 1092 },
      ],
    };
    const answer = await answerBoloQuestionText("Shubh Vivah kitna owe karta hai?", facts, delegate);
    expect(answer.answer).toBe("Shubh Vivah Caterers owes ₹50,000 across 2 orders, due Tue 1 Dec.");
    expect(answer.facts).toEqual([{ label: "Shubh Vivah Caterers owes", cents: 50_000_00, date: "2026-12-01" }]);
    expect(delegate).not.toHaveBeenCalled();
  });

  it("omits the due day when the owed order has none", async () => {
    const delegate = delegateSpy();
    const facts: BoloFacts = {
      ...FACTS,
      owed: [{ customerName: "Sunita Sharma", amountCents: 450_00, dueOn: null, orderNumber: 1091 }],
    };
    const answer = await answerBoloQuestionText("Sunita ka kitna pending hai?", facts, delegate);
    expect(answer.answer).toBe("Sunita Sharma owes ₹450.");
    expect(answer.facts).toEqual([{ label: "Sunita Sharma owes", cents: 450_00, date: null }]);
    expect(delegate).not.toHaveBeenCalled();
  });

  it("clarifies an unknown customer name instead of guessing", async () => {
    const delegate = delegateSpy();
    const answer = await answerBoloQuestionText("Ramesh ka kitna pending hai?", FACTS, delegate);
    expect(answer).toEqual({
      question: "Ramesh ka kitna pending hai?",
      answer:
        'I don\'t have a customer named "Ramesh" in this shop\'s records. Did you mean one of: Shubh Vivah Caterers, Sunita Sharma, Kavita Jain?',
      facts: [],
      toolsUsed: [],
      source: "fallback",
    });
    expect(delegate).not.toHaveBeenCalled();
  });

  it("does not clarify a known supplier name: the question goes to the delegate", async () => {
    const delegate = delegateSpy();
    const question = "Doodhwala Dairy ka kitna pending hai?";
    expect(boloUnknownNameClarification(question, FACTS)).toBeNull();
    const answer = await answerBoloQuestionText(question, FACTS, delegate);
    expect(delegate).toHaveBeenCalledWith(question);
    expect(answer.answer).toBe("answered by the delegate");
  });

  it("does not clarify a known customer with nothing owed", async () => {
    expect(boloUnknownNameClarification("Sunita ka kitna pending hai?", FACTS)).toBeNull();
  });

  it("does not guess between two customers who share a name token", async () => {
    const delegate = delegateSpy();
    const facts: BoloFacts = {
      ...FACTS,
      owed: [
        { customerName: "Aman Gill", amountCents: 100_00, dueOn: "2026-12-02", orderNumber: 1 },
        { customerName: "Ravi Gill", amountCents: 200_00, dueOn: "2026-12-04", orderNumber: 2 },
      ],
    };
    const answer = await answerBoloQuestionText("Gill ka kitna pending hai?", facts, delegate);
    // Not Aman Gill's money, not Ravi Gill's money: the question goes on (to clarification/delegate).
    expect(delegate).toHaveBeenCalledWith("Gill ka kitna pending hai?");
    expect(answer.answer).toBe("answered by the delegate");
  });

  it("does not clarify family or month words as unknown customers", async () => {
    expect(boloUnknownNameClarification("Mummy ka balance kitna hai?", FACTS)).toBeNull();
    expect(boloUnknownNameClarification("December ka kitna pending hai?", FACTS)).toBeNull();
  });

  it("reports only the outstanding 23,000 for a pending question after a verified 25,000 part payment", async () => {
    const delegate = delegateSpy();
    const answer = await answerBoloQuestionText("Shubh ka kitna pending hai?", PARTIAL_FACTS, delegate);
    expect(answer).toEqual({
      question: "Shubh ka kitna pending hai?",
      answer: "Shubh Vivah Caterers owes ₹23,000, due Tue 1 Dec. Total was ₹48,000 and ₹25,000 is paid.",
      facts: [{ label: "Shubh Vivah Caterers owes", cents: 23_000_00, date: "2026-12-01" }],
      toolsUsed: ["boloOwed"],
      source: "fallback",
    });
    expect(answer.answer).not.toContain("owes ₹48,000");
    expect(delegate).not.toHaveBeenCalled();
  });

  it("answers a promised question with the original 48,000, the 25,000 paid and the 23,000 still pending", async () => {
    const delegate = delegateSpy();
    const question = "Shubh Vivah ne kitna payment promise kiya tha?";
    const answer = await answerBoloQuestionText(question, PARTIAL_FACTS, delegate);
    expect(answer).toEqual({
      question,
      answer: "Shubh Vivah Caterers promised ₹48,000, due Tue 1 Dec. ₹25,000 is paid and ₹23,000 is still pending.",
      facts: [{ label: "Shubh Vivah Caterers promised", cents: 48_000_00, date: "2026-12-01" }],
      toolsUsed: ["boloOwed"],
      source: "fallback",
    });
    expect(delegate).not.toHaveBeenCalled();
  });

  it("answers a promised question with the 30,000 commitment, the 5,000 still to come under it, and the 23,000 still pending in total", async () => {
    const delegate = delegateSpy();
    const facts: BoloFacts = {
      ...PARTIAL_FACTS,
      owed: [{ ...PARTIAL_FACTS.owed[0]!, promisedAmountCents: 30_000_00, promisedDate: "2026-12-10" }],
    };
    const question = "Shubh Vivah ne kitna payment promise kiya tha?";
    const answer = await answerBoloQuestionText(question, facts, delegate);
    expect(answer).toEqual({
      question,
      answer:
        "Shubh Vivah Caterers promised ₹30,000, due Thu 10 Dec. ₹25,000 is paid and ₹5,000 is still to come under that promise. ₹23,000 is still pending in total.",
      facts: [{ label: "Shubh Vivah Caterers promised", cents: 30_000_00, date: "2026-12-10" }],
      toolsUsed: ["boloOwed"],
      source: "fallback",
    });
    // The unpromised ₹18,000 is not presented as forgiven, and the commitment is not the whole total.
    expect(answer.answer).not.toContain("promised ₹48,000");
    expect(answer.answer).not.toContain("forgiven");
    expect(delegate).not.toHaveBeenCalled();
  });

  it("answers a paid question with the 25,000 received, not with what is owed", async () => {
    const delegate = delegateSpy();
    const question = "Shubh Vivah ne kitna pay kiya hai?";
    const answer = await answerBoloQuestionText(question, PARTIAL_FACTS, delegate);
    expect(answer).toEqual({
      question,
      answer: "Shubh Vivah Caterers has paid ₹25,000 of ₹48,000. ₹23,000 is still pending, due Tue 1 Dec.",
      facts: [{ label: "Shubh Vivah Caterers paid", cents: 25_000_00, date: "2026-12-01" }],
      toolsUsed: ["boloOwed"],
      source: "fallback",
    });
    expect(delegate).not.toHaveBeenCalled();
  });

  it("passes any other question to the delegate unchanged", async () => {
    const delegate = delegateSpy();
    const answer = await answerBoloQuestionText("When is my next short day?", FACTS, delegate);
    expect(delegate).toHaveBeenCalledWith("When is my next short day?");
    expect(answer).toMatchObject({ answer: "answered by the delegate", source: "ai" });
  });
});
