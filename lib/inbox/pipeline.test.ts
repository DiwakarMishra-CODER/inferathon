import { describe, expect, it } from "vitest";
import type { InboxKind } from "@/types";
import { buildDemoSeed } from "@/lib/demo";
import { SieStopped, SieUnsure, type SieApi, type SieCallInfo } from "@/lib/sie";
import { demoInboxContext } from "./context";
import { readMessage } from "./pipeline";
import { KINDS } from "./rules";
import { OCR_DAIRY_PARCHI, OCR_GHEE_BILL, OCR_UPI_FAKE, OCR_UPI_GENUINE } from "./recorded-ocr";

/**
 * The whole agent on the demo shop (today Thu 3 Dec 2026), with SIE replaced by replies written down here.
 *
 * RECORDED: what SIE Serverless actually answered in our one-time Hindi test on 2 Dec 2026 (the Whisper transcript,
 * the Qwen English, the top two sorting probabilities, the milk bill's fields). That test sent the English without the
 * "From ... :" line code now adds, so the sorting numbers are close to, not exactly, what the app sees; the kinds not
 * recorded share the rest evenly. STAND-IN: hand-written replies in the shape SIE returns, as in the SIE cookbook's
 * self-checks. Nothing here calls SIE or costs credit.
 */

const info = (model: string): SieCallInfo => ({ model, ms: 1, credits: 1 });

/** A probability for every kind: the recorded top two, the rest shared evenly. */
function spread(top: [InboxKind, number], second: [InboxKind, number]): Record<string, number> {
  const rest = (Object.keys(KINDS) as InboxKind[]).filter((k) => k !== top[0] && k !== second[0]);
  const share = (1 - top[1] - second[1]) / rest.length;
  return Object.fromEntries([top, second, ...rest.map((k) => [k, share] as const)]);
}

interface Script {
  transcript?: string;
  ocr?: string;
  english?: string;
  kinds?: Record<string, number>;
  fields?: Record<string, string>;
  fail?: Partial<Record<"transcribe" | "chat" | "decide" | "fields", Error>>;
}

function stand(script: Script) {
  const calls: string[] = [];
  const sie: SieApi = {
    async transcribe(model) {
      calls.push("transcribe");
      if (script.fail?.transcribe) throw script.fail.transcribe;
      return { text: script.transcript ?? "", info: info(model) };
    },
    async readImage(model) {
      calls.push("readImage");
      return { text: script.ocr ?? "", info: info(model) };
    },
    async chat(model) {
      calls.push("chat");
      if (script.fail?.chat) throw script.fail.chat;
      return { text: script.english ?? "", info: info(model) };
    },
    async decide(model) {
      calls.push("decide");
      if (script.fail?.decide) throw script.fail.decide;
      return { probabilities: script.kinds ?? {}, info: info(model) };
    },
    async fields(model) {
      calls.push("fields");
      if (script.fail?.fields) throw script.fail.fields;
      return { values: script.fields ?? {}, info: info(model) };
    },
  };
  return { sie, calls };
}

const ctx = demoInboxContext();

describe("the hero: the dairy's bill went up", () => {
  it("reads 62k and guruvar, finds the milk payment on Thu 10 Dec, and shows the short day getting worse", async () => {
    const { sie, calls } = stand({
      english: "Lakshmi ji, the milk bill has reached Rs 62,000, please send it by Thursday. - Doodhwala Dairy", // RECORDED
      kinds: spread(["supplier_bill", 0.68], ["customer_order", 0.1]), // RECORDED top two
      fields: { amount: "Rs 62,000", when: "Thursday", what: "milk bill" }, // RECORDED
    });
    const r = await readMessage({ sender: "Doodhwala Dairy", text: "Lakshmi ji doodh ka bill 62k ho gaya hai, guruvar tak bhej dena 🙏" }, sie, ctx);
    expect(calls).toEqual(["chat", "decide", "fields"]);
    expect(r).toMatchObject({
      status: "CHECKS_PASSED",
      kind: "supplier_bill",
      from: { kind: "SUPPLIER", name: "Doodhwala Dairy" },
      amountCents: 62_000_00,
      date: "2026-12-10",
      questions: [],
      proposal: { kind: "UPDATE_PAYMENT", title: "Doodhwala Dairy: ₹62,000 on Thu 10 Dec", label: "Doodhwala Dairy", amountCents: 62_000_00, date: "2026-12-10", fromAmountCents: 60_000_00, fromDate: "2026-12-10" },
      impact: { date: "2026-12-10", beforeCents: 43_000_00, afterCents: 41_000_00, beforeShortCents: 7_000_00, afterShortCents: 9_000_00, beforeState: "short", afterState: "short" },
    });
    expect(r.proposal!.detail).toBe("The planned payment was ₹60,000 on Thu 10 Dec. This bill is up ₹2,000 from ₹60,000.");
    expect(r.impact!.headlineAfter).toContain("₹9,000 short");
    expect(r.trace.map((t) => [t.step, t.model])).toEqual([
      ["match", null],
      ["tidy", "Qwen/Qwen3.5-4B"],
      ["sort", "fastino/GLiNER2.5-Decide"],
      ["fields", "fastino/gliner2-large-v1"],
      ["check", null],
      ["impact", null],
    ]);
    expect(r.trace.find((t) => t.step === "impact")!.detail).toBe("Thu 10 Dec ends at ₹41,000 instead of ₹43,000: ₹7,000 short becomes ₹9,000 short.");
    expect(r.totalCredits).toBe(3);
  });

  it("the same bill as a Hindi voice note: Whisper's slip becomes a question, not a guess", async () => {
    const { sie, calls } = stand({
      transcript: "लक्षमी जी, इस बार दूद का बिल बासत हजार रुपए है, गुरुवार तक घेज दीजे.", // RECORDED
      english: "Lakshmi ji, this time the milk bill is basat thousand rupees, please send it by Thursday.", // RECORDED
      kinds: spread(["supplier_bill", 0.63], ["customer_order", 0.11]), // RECORDED top two
      fields: { amount: "basat thousand rupees", when: "Thursday", what: "milk bill" }, // STAND-IN
    });
    const r = await readMessage({ sender: "Doodhwala Dairy", audio: { data: new Uint8Array(4), format: "wav" } }, sie, ctx);
    expect(calls).toEqual(["transcribe", "chat", "decide", "fields"]);
    expect(r).toMatchObject({ source: "VOICE", status: "QUESTION", amountCents: 62_000_00, date: "2026-12-10", proposal: { kind: "UPDATE_PAYMENT" } });
    expect(r.questions).toEqual(['I heard "बासत हजार". Is it ₹62,000?']);
    expect(r.trace[0]).toMatchObject({ step: "read", model: "openai/whisper-large-v3-turbo", title: "Listened to the voice note" });
  });
});

describe("customers", () => {
  it("a promise to pay tomorrow covers the short day, counted as promised", async () => {
    const { sie } = stand({
      english: "Namaste ji, we will definitely make the payment of 48,000 tomorrow. We got a bit late due to wedding work. - Shubh Vivah Caterers", // RECORDED
      kinds: spread(["payment_promise", 0.75], ["payment_made", 0.06]), // RECORDED top two
      fields: { amount: "48,000", when: "tomorrow" }, // STAND-IN
    });
    const r = await readMessage({ sender: "Shubh Vivah Caterers", text: "Namaste ji, 48000 ka payment kal pakka kar denge. Shaadi ke kaam me thoda late ho gaya." }, sie, ctx);
    expect(r).toMatchObject({
      status: "CHECKS_PASSED",
      kind: "payment_promise",
      date: "2026-12-04",
      proposal: { kind: "EXPECT_MONEY", title: "Expect ₹48,000 from Shubh Vivah Caterers on Fri 4 Dec", amountCents: 48_000_00 },
      impact: { date: "2026-12-10", beforeState: "short", afterState: "covered", afterCents: 91_000_00 },
    });
  });

  it("a payment with a UTR that isn't in the UPI records is a warning: the fake-screenshot check", async () => {
    const { sie, calls } = stand({ kinds: spread(["payment_made", 0.84], ["supplier_bill", 0.05]), fields: { amount: "Rs 48,000", reference: "612345678901" } }); // STAND-IN
    const r = await readMessage({ sender: "Shubh Vivah Caterers", text: "Paid Rs 48,000 by UPI, UTR 612345678901. Please confirm." }, sie, ctx);
    expect(calls).toEqual(["decide", "fields"]); // English, so no tidy call
    expect(r.status).toBe("QUESTION");
    expect(r.questions).toEqual(["UTR 612345678901 isn't in your UPI records. Don't treat it as paid, or hand over goods, until it shows up."]);
    expect(r.proposal?.title).toBe("Not in your UPI records");
  });

  it("a UTR that is in the UPI records, for the right amount, is already known", async () => {
    const seed = buildDemoSeed("st_preview", ctx.today, "run_preview");
    const paid = seed.orders.find((o) => o.status === "PAID" && o.utr)!;
    const customer = seed.customers.find((c) => c.id === paid.customerId)!;
    const rupees = paid.totalCents / 100;
    const { sie } = stand({ kinds: spread(["payment_made", 0.84], ["supplier_bill", 0.05]), fields: { amount: `Rs ${rupees}`, reference: paid.utr! } }); // STAND-IN
    const r = await readMessage({ sender: customer.name, text: `Paid Rs ${rupees} by UPI, UTR ${paid.utr}.` }, sie, ctx);
    expect(r).toMatchObject({ status: "MATCHES_EXISTING", proposal: { kind: "NOTE", title: `Paid: order #${paid.number}, ₹${rupees.toLocaleString("en-IN")}` } });
  });
});

describe("staff, suppliers and greetings", () => {
  it("Mohan's kadhai: code sets aside 'a customer's order' because Mohan is staff, and shows when it fits", async () => {
    const { sie } = stand({
      english: "Didi, the handle of the big wok has broken, a new wok will be needed, it will cost 8,000 to 9,000. - Mohan", // RECORDED
      kinds: spread(["customer_order", 0.37], ["staff_request", 0.22]), // RECORDED top two
      fields: { amount: "8,000 to 9,000", what: "a new wok" }, // STAND-IN
    });
    const r = await readMessage({ sender: "Mohan", text: "Didi badi kadhai ka handle toot gaya, nayi kadhai lagegi, 8-9 hazaar ki aayegi." }, sie, ctx);
    expect(r).toMatchObject({ status: "CHECKS_PASSED", kind: "staff_request", from: { kind: "STAFF" }, amountCents: 9_000_00 });
    expect(r.trace.find((t) => t.step === "sort")!.detail).toContain("Set aside a customer's order (37%): Mohan is staff.");
    expect(r.proposal).toMatchObject({ kind: "ADD_GOAL", title: "Add to Want to do: a new wok, ₹9,000", label: "New wok", date: "2026-12-11" });
    expect(r.impact).toMatchObject({ date: "2026-12-10", afterCents: 34_000_00, afterShortCents: 16_000_00 });
  });

  it("a price rise is worked out by code on the usual bill", async () => {
    const { sie } = stand({ kinds: spread(["price_change", 0.71], ["nothing_to_do", 0.14]), fields: { what: "ghee rate" } }); // RECORDED top two, fields STAND-IN
    const r = await readMessage({ sender: "Ghee Shakkar Traders", text: "Hi, this is Ghee Shakkar Traders. From January the ghee rate goes up by 5%. Please note." }, sie, ctx);
    expect(r).toMatchObject({ status: "CHECKS_PASSED", proposal: { kind: "NOTE", title: "Ghee Shakkar Traders: prices going up 5%", detail: "A usual ₹42,000 bill would become about ₹44,100." } });
  });

  it("a greeting is nothing to do, and the details step is skipped", async () => {
    const { sie, calls } = stand({ kinds: spread(["nothing_to_do", 0.85], ["staff_request", 0.06]) }); // RECORDED top two
    const r = await readMessage({ sender: "Jwala Gas Agency", text: "Happy Diwali from all of us at Jwala Gas Agency!" }, sie, ctx);
    expect(r.status).toBe("NO_ACTION");
    expect(calls).toEqual(["decide"]);
  });
});

describe("asking instead of guessing", () => {
  it("asks when two kinds are close", async () => {
    const { sie } = stand({ kinds: spread(["customer_order", 0.36], ["payment_promise", 0.3]), fields: {} });
    const r = await readMessage({ sender: "Rohan Mehta", text: "Order the usual sweets please, will settle up after." }, sie, ctx);
    expect(r.status).toBe("QUESTION");
    expect(r.questions[0]).toBe("Is this a customer's order or a promise to pay?");
  });

  it("asks which amount when the message has two and the model's doesn't match", async () => {
    const { sie } = stand({ kinds: spread(["supplier_bill", 0.8], ["price_change", 0.05]), fields: { amount: "Rs 70,000" } });
    const r = await readMessage({ sender: "Doodhwala Dairy", text: "Bill Rs 62,000 for this time, Rs 64,000 next time." }, sie, ctx);
    expect(r.questions).toContain("Which amount: ₹62,000 or ₹64,000?");
  });

  it("ignores an amount the English made up, and says so", async () => {
    const { sie } = stand({ english: "The milk bill is Rs 65,000, please pay by Thursday. - Doodhwala Dairy", kinds: spread(["supplier_bill", 0.8], ["price_change", 0.05]), fields: { amount: "Rs 65,000", when: "Thursday" } });
    const r = await readMessage({ sender: "Doodhwala Dairy", text: "doodh ka bill 62k hai, guruvar tak" }, sie, ctx);
    expect(r.amountCents).toBe(62_000_00);
    expect(r.trace.find((t) => t.step === "tidy")!.detail).toContain("The English has ₹65,000, which code couldn't find in the message");
  });

  it("turns a passing SIE problem into a question, and stops on a refusal", async () => {
    const busy = stand({ fail: { decide: new SieUnsure("model loading") } });
    const r = await readMessage({ sender: "Doodhwala Dairy", text: "Bill Rs 62,000 due Thursday." }, busy.sie, ctx);
    expect(r).toMatchObject({ status: "QUESTION", questions: ["I couldn't work out what the message asks for just now. Try again in a minute."] });
    const refused = stand({ fail: { decide: new SieStopped("SIE refused: no credits") } });
    await expect(readMessage({ sender: "Doodhwala Dairy", text: "Bill Rs 62,000 due Thursday." }, refused.sie, ctx)).rejects.toThrow("no credits");
  });
});

describe("photos: bills and payment screenshots (OCR recorded from SIE on 3 Dec 2026)", () => {
  const photo = new Uint8Array(4);

  it("the printed ghee bill: its own total line, it adds up, due 18 Dec, already on the month", async () => {
    const { sie, calls } = stand({ ocr: OCR_GHEE_BILL, kinds: spread(["supplier_bill", 0.8], ["price_change", 0.05]), fields: { amount: "28,500.00", when: "02/12/2026", what: "desi ghee" } }); // fields STAND-IN, deliberately wrong
    const r = await readMessage({ sender: "Ghee Shakkar Traders", image: photo }, sie, ctx);
    expect(calls).toEqual(["readImage", "decide", "fields"]);
    expect(r).toMatchObject({ source: "PHOTO", status: "MATCHES_EXISTING", amountCents: 42_000_00, date: "2026-12-18", proposal: { kind: "NOTE", title: "Already on your month: Ghee Shakkar Traders, ₹42,000 on Fri 18 Dec" } });
    const check = r.trace.find((t) => t.step === "check")!.detail;
    expect(check).toContain('Total ₹42,000, from the bill\'s line "TOTAL AMOUNT DUE | Rs 42,000.00".');
    expect(check).toContain("The bill adds up: ₹40,000 + ₹2,000 = ₹42,000.");
    expect(check).toContain('"18/12/2026" read day first, Fri 18 Dec');
  });

  it("the hand-written dairy parchi, forwarded by someone unknown: the supplier is found at the top, the bill went up", async () => {
    const { sie } = stand({ ocr: OCR_DAIRY_PARCHI, kinds: spread(["supplier_bill", 0.75], ["price_change", 0.05]), fields: { amount: "Rs 62,000", when: "Guruvar 10/12" } }); // STAND-IN
    const r = await readMessage({ sender: "Ramesh", image: photo }, sie, ctx);
    expect(r).toMatchObject({ status: "CHECKS_PASSED", from: { kind: "SUPPLIER", name: "Doodhwala Dairy" }, amountCents: 62_000_00, date: "2026-12-10", proposal: { kind: "UPDATE_PAYMENT", fromAmountCents: 60_000_00 } });
    expect(r.trace.find((t) => t.step === "match")!.detail).toBe("Doodhwala Dairy (a supplier), named at the top of the bill");
    expect(r.trace.find((t) => t.step === "check")!.detail).toContain("The bill adds up: ₹52,000 + ₹10,000 = ₹62,000.");
    expect(r.impact).toMatchObject({ afterShortCents: 9_000_00 });
  });

  it("when the details model fails on a bill (seen live), code still reads the total and the due day", async () => {
    const { sie } = stand({ ocr: OCR_GHEE_BILL, kinds: spread(["supplier_bill", 0.9], ["nothing_to_do", 0.07]), fail: { fields: new SieUnsure("internal error") } });
    const r = await readMessage({ sender: "Ghee Shakkar Traders", image: photo }, sie, ctx);
    expect(r).toMatchObject({ status: "MATCHES_EXISTING", amountCents: 42_000_00, date: "2026-12-18" });
    expect(r.trace.find((t) => t.step === "fields")).toMatchObject({ ok: false, title: "Couldn't pick out the details" });
  });

  it("a bill photo in English letters isn't rewritten into English (no tidy call)", async () => {
    const { sie, calls } = stand({ ocr: OCR_DAIRY_PARCHI, kinds: spread(["supplier_bill", 0.9], ["nothing_to_do", 0.05]), fields: {} });
    await readMessage({ sender: "Doodhwala Dairy", image: photo }, sie, ctx);
    expect(calls).toEqual(["readImage", "decide", "fields"]);
  });

  it("a genuine payment screenshot: the UTR, amount and UPI ID match the records", async () => {
    const { sie } = stand({ ocr: OCR_UPI_GENUINE, kinds: spread(["payment_made", 0.85], ["customer_order", 0.05]), fields: { amount: "₹1,760", reference: "4000 0000 1648" } }); // STAND-IN
    const r = await readMessage({ sender: "Fatima Sheikh", image: photo }, sie, ctx);
    expect(r).toMatchObject({ status: "MATCHES_EXISTING", amountCents: 1_760_00, proposal: { title: "Paid: order #1648, ₹1,760", detail: "UTR 400000001648 is in your UPI records, from Fatima Sheikh, paid to chashni.sweets@sim." } });
  });

  it("a fake payment screenshot: the UTR isn't in the records, so don't hand over the order", async () => {
    const { sie } = stand({ ocr: OCR_UPI_FAKE, kinds: spread(["payment_made", 0.85], ["payment_promise", 0.05]), fields: { amount: "₹48,000", reference: "6123 4567 8901" } }); // STAND-IN
    const r = await readMessage({ sender: "Shubh Vivah Caterers", image: photo }, sie, ctx);
    expect(r.status).toBe("QUESTION");
    expect(r.questions).toEqual(["UTR 612345678901 isn't in your UPI records. Don't treat it as paid, or hand over goods, until it shows up."]);
    expect(r.proposal?.detail).toBe("No payment with UTR 612345678901 has reached the shop's account. A screenshot can be edited; your UPI records can't.");
  });

  it("a screenshot paid to someone else's UPI ID is caught before the UTR is even checked", async () => {
    const { sie } = stand({ ocr: OCR_UPI_GENUINE.replace("chashni.sweets@sim", "chashni.sweetz@sim"), kinds: spread(["payment_made", 0.85], ["customer_order", 0.05]), fields: {} });
    const r = await readMessage({ sender: "Fatima Sheikh", image: photo }, sie, ctx);
    expect(r.questions[0]).toBe("This payment went to chashni.sweetz@sim, not your UPI ID (chashni.sweets@sim). Don't treat it as paid.");
  });
});
