import type { Due, Forecast, InboxContact, InboxImpact, InboxKind, InboxProposal, InboxResult, InboxStatus, InboxTraceStep, IsoDate } from "@/types";
import { buildHeadline, type Adjustment } from "@/lib/forecast";
import { SieUnsure, type SieApi, type SieCallInfo, searchEvidence } from "@/lib/sie";
import { addDays, daysBetween, formatDay, isIsoDate } from "@/lib/shared/dates";
import { formatRupees, formatShortfall } from "@/lib/shared/money";
import type { InboxContext, OpenOrder } from "./context";
import { askForDay, dayNamedIn, resolveDay } from "./dates";
import { billAddsUp, billTotal, dueLine, normalizeUtr, plainLines, upiIdsIn, utrIn, withoutItemRows } from "./documents";
import { advanceSplit, amountOf, amountsIn, normalizeDigits, perUnitPrice, replacedAmount, saysAdvance, type FoundAmount } from "./numbers";
import { orderTotal, pricedLines, quantitiesInMessage, readOrder } from "./order";
import { describeSender, findNamedContact, matchContact } from "./people";
import { creditOnBill } from "./credits";
import { decideLink, describeOrder, scoreWords } from "./link";
import { AIMED_AT_AGENT, FIELDS, HINGLISH, KIND_WORDS, KINDS, KINDS_BY_SENDER, LINK_INSTRUCTION, MODELS, SORT_QUESTION, THRESHOLDS, TIDY_SYSTEM } from "./rules";

/**
 * The inbox agent, as a workflow in the SIE cookbook's style: small models read, code checks, the owner decides.
 *
 *   read    voice note -> Whisper; photo -> LightOnOCR          (SIE, only when it isn't text yet)
 *   who     the sender, matched to suppliers, customers, staff  (code)
 *   tidy    Hinglish or Hindi -> plain English                  (SIE: Qwen), then every amount re-checked by code
 *   sort    what it asks for, with a probability per kind        (SIE: GLiNER2.5-Decide), kinds the sender can't send removed by code
 *   fields  amount, day, item, payment reference as spans        (SIE: gliner2)
 *   check   amounts and days read by code from the message      (code: AI never calculates money)
 *   propose the change to the month and what it does to the short day (code: the forecast engine)
 *
 * Nothing is saved or sent here. Anything missing, vague or doubtful becomes a question, never a guess.
 */

export interface InboxInput {
  /** The sender's name as WhatsApp shows it. */
  sender: string;
  text?: string;
  audio?: { data: Uint8Array; format: string };
  image?: Uint8Array;
  /** The day the message was sent (owner-forwarded today: omit; imported historical chat: the message's own day). Relative days in the text (kal, mahine ke end...) resolve against this day, never against upload day. */
  at?: IsoDate;
}

function capital(text: string): string {
  const t = text.trim().replace(/^(?:a|an|the)\s+/i, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function clip(text: string, max = 220): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function percent(p: number): string {
  return `${Math.round(p * 100)}%`;
}

function customerCreditNote(ctx: InboxContext, customerId: string, customerName: string, newOrderCents: number): string {
  const outstanding = ctx.openOrders
    .filter((order) => order.customerId === customerId)
    .map((order) => ({ ...order, amountCents: Math.max(0, order.totalCents - order.receivedCents) }))
    .filter((order) => order.amountCents > 0);
  const notes: string[] = [];

  if (outstanding.length > 0) {
    const byDueDate = new Map<IsoDate | null, number>();
    for (const order of outstanding) {
      byDueDate.set(order.dueOn, (byDueDate.get(order.dueOn) ?? 0) + order.amountCents);
    }
    const dueDetails = [...byDueDate.entries()]
      .sort(([a], [b]) => (a ?? "9999-12-31").localeCompare(b ?? "9999-12-31"))
      .map(([dueOn, amountCents]) => `${formatRupees(amountCents)}${dueOn ? ` due ${formatDay(dueOn)}` : " with no due date recorded"}`)
      .join("; ");
    const total = outstanding.reduce((sum, order) => sum + order.amountCents, 0);
    const count = outstanding.length;
    notes.push(`${customerName} still owes ${formatRupees(total)}${count > 1 ? ` across ${count} unpaid orders` : ""}: ${dueDetails}.`);
  }

  const latePayments = ctx.paidOrderHistory
    .filter((order) => order.customerId === customerId)
    .map((order) => ({ ...order, daysLate: daysBetween(order.dueOn, order.paidOn) }))
    .filter((order) => order.daysLate > 0)
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.orderNumber - a.orderNumber);
  if (latePayments.length > 0) {
    const latest = latePayments[0]!;
    const averageDaysLate = Math.round(latePayments.reduce((sum, order) => sum + order.daysLate, 0) / latePayments.length);
    const count = latePayments.length;
    notes.push(
      `Past payment history: ${count} ${count === 1 ? "order was" : "orders were"} paid late; most recently order #${latest.orderNumber} (${formatRupees(latest.totalCents)}) was paid ${latest.daysLate} ${latest.daysLate === 1 ? "day" : "days"} late (due ${formatDay(latest.dueOn)}, paid ${formatDay(latest.paidOn)}); average ${averageDaysLate} ${averageDaysLate === 1 ? "day" : "days"} late.`,
    );
  }

  if (outstanding.length > 0 || latePayments.length > 0) {
    // Round half the order up to a whole rupee for the advance suggestion. An order not priced yet has no half to
    // name, so the advice stays general rather than "Ask for ₹0".
    const advanceCents = Math.ceil(newOrderCents / 200) * 100;
    notes.push(
      advanceCents > 0
        ? `Ask for ${formatRupees(advanceCents)} (half this order) in advance before you start.`
        : "Ask for half the order in advance once it's priced.",
    );
  }

  return notes.length ? ` Credit check: ${notes.join(" ")}` : "";
}

/**
 * Words that schedule another payment alongside one already counted ("pehli kisht ... baaki baad
 * mein", "the first instalment", "the rest later"): the message is adding a promise, not restating
 * the one already there. Checked on the message and its plain-English version, in code.
 */
function hasSecondScheduleMarker(text: string): boolean {
  const t = text.toLowerCase();
  return [
    /\b(first|second|third|fourth|another|additional|next)\s+(instalment|installment|kisht|payment|part)\b/,
    /\bpehli\s+(kisht|payment)\b/,
    /\b(dusri|doosri)\s+(kisht|payment)\b/,
    /\bbaaki\b[^.]*\b(baad|later)\b/,
    /\brest\b[^.]*\blater\b/,
    /\bpart[- ]payment\b/,
  ].some((re) => re.test(t));
}

export async function readMessage(input: InboxInput, sie: SieApi, ctx: InboxContext): Promise<InboxResult> {
  // Every relative day in the message counts from the day it was sent, not the day it is read: a forwarded
  // message was sent today (`ctx.today`), an imported one carries its own day in `input.at`.
  const refDay: IsoDate = input.at && isIsoDate(input.at) ? input.at : ctx.today;
  const trace: InboxTraceStep[] = [];
  const questions: string[] = [];
  const source: InboxResult["source"] = input.audio ? "VOICE" : input.image ? "PHOTO" : "TEXT";
  const fromSie = (step: InboxTraceStep["step"], title: string, info: SieCallInfo, detail: string, ok = true) =>
    trace.push({ step, title, model: info.model, ms: info.ms, credits: info.credits, detail, ok });
  const byCode = (step: InboxTraceStep["step"], title: string, started: number, detail: string, ok = true) =>
    trace.push({ step, title, model: null, ms: Date.now() - started, credits: null, detail, ok });

  let original = (input.text ?? "").trim();
  let english: string | null = null;
  let from: InboxContact = { kind: "UNKNOWN", id: null, name: input.sender.trim() || "Someone" };
  let kind: InboxKind | null = null;
  let confidence: number | null = null;
  let runnerUp: InboxResult["runnerUp"] = null;
  let fields: InboxResult["fields"] = {};
  let amount: FoundAmount | null = null;
  /** An advance the message says was paid on the order, kept apart from the order's amount. */
  let advancePaid: FoundAmount | null = null;
  let date: IsoDate | null = null;
  let proposal: InboxProposal | null = null;
  let impact: InboxImpact | null = null;
  let matchesExisting = false;

  const finish = (status?: InboxStatus): InboxResult => {
    const decided: InboxStatus = status ?? (questions.length > 0 || !kind ? "QUESTION" : kind === "nothing_to_do" ? "NO_ACTION" : matchesExisting ? "MATCHES_EXISTING" : "CHECKS_PASSED");
    return {
      sender: input.sender,
      source,
      original,
      english,
      kind,
      confidence,
      runnerUp,
      fields,
      amountCents: amount?.cents ?? null,
      date,
      from,
      status: decided,
      questions,
      proposal,
      impact,
      trace,
      totalMs: trace.reduce((s, t) => s + t.ms, 0),
      totalCredits: trace.reduce((s, t) => s + (t.credits ?? 0), 0),
      changeId: null,
    };
  };
  /** An SIE call that may work on a retry: the message becomes a question and the run stops there. */
  const unsure = (what: string, error: SieUnsure) => {
    trace.push({ step: "check", title: `Couldn't ${what}`, model: null, ms: 0, credits: null, detail: error.message, ok: false });
    questions.push(`I couldn't ${what} just now. Try again in a minute.`);
    return finish("QUESTION");
  };

  // 1. Read what isn't text yet.
  try {
    if (input.audio) {
      const r = await sie.transcribe(MODELS.speech, input.audio);
      fromSie("read", "Listened to the voice note", r.info, `"${clip(r.text)}"`, r.text.length >= THRESHOLDS.minTextChars);
      original = [r.text, original].filter(Boolean).join("\n");
    }
    if (input.image) {
      const r = await sie.readImage(MODELS.ocr, input.image);
      // OCR answers in Markdown, bills sometimes as an HTML table: code turns it into plain lines first.
      const lines = plainLines(r.text);
      fromSie("read", "Read the photo", r.info, `"${clip(lines.replace(/\n/g, " / "), 320)}"`, lines.length >= THRESHOLDS.minTextChars);
      original = [original, lines].filter(Boolean).join("\n");
    }
  } catch (error) {
    if (error instanceof SieUnsure) return unsure(source === "VOICE" ? "listen to the voice note" : "read the photo", error);
    throw error;
  }
  original = original.slice(0, THRESHOLDS.maxTextChars);
  if (original.replace(/\s/g, "").length < THRESHOLDS.minTextChars) {
    if (source === "TEXT" && original.trim() !== "") {
      // "ok ji", "👍": a reply, not news. Nothing changes and nothing needs asking.
      kind = "nothing_to_do";
      byCode("check", "Too short to change anything", Date.now(), `"${original.trim()}" says nothing for the month.`);
      return finish("NO_ACTION");
    }
    questions.push(source === "TEXT" ? "The message is empty." : "I couldn't read this. Can you type what it says?");
    return finish("QUESTION");
  }

  // 2. Who sent it.
  let started = Date.now();
  from = matchContact(input.sender, ctx.contacts);
  let foundOnPhoto = false;
  if (from.kind === "UNKNOWN" && source === "PHOTO") {
    // A bill names its supplier at the top: try its first lines, one at a time.
    for (const line of original.split("\n").slice(0, 4)) {
      const named = matchContact(line, ctx.contacts, true);
      if (named.kind !== "UNKNOWN") {
        from = named;
        foundOnPhoto = true;
        break;
      }
    }
  }
  // What a customer owes, from the shop's records: "Pooja Sharma (a customer, owes ₹360)" helps sort "360 ka hisaab".
  const owing = from.kind === "CUSTOMER" ? ctx.openOrders.filter((o) => o.customerId === from.id) : [];
  const owes = owing.length > 0 ? `owes ${formatRupees(owing.reduce((sum, o) => sum + Math.max(0, o.totalCents - o.receivedCents), 0))}` : null;
  const who = describeSender(from, ctx.contacts, owes);
  byCode(
    "match",
    "Found who sent it",
    started,
    from.kind === "UNKNOWN" ? `${from.name} isn't in your suppliers, customers or staff.` : `${who}${foundOnPhoto ? ", named at the top of the bill" : ""}`,
  );

  // 3. Hinglish or Hindi to plain English, then check its amounts against the message.
  const originalAmounts = amountsIn(original);
  // A photo is tidied only when it's in Hindi script: a bill or screenshot in English letters reads as it is, and
  // rewriting a whole bill invites the model to add things (seen live: it added a line that wasn't on the bill).
  const hindiScript = /[ऀ-ॿ]/.test(original);
  if (hindiScript || (source !== "PHOTO" && HINGLISH.test(original))) {
    try {
      const r = await sie.chat(MODELS.tidy, TIDY_SYSTEM, original, THRESHOLDS.tidyMaxTokens);
      english = r.text.trim().replace(/^["“]|["”]$/g, "");
      const extra = amountsIn(english).filter((a) => !originalAmounts.some((o) => o.cents === a.cents));
      const check = extra.length
        ? ` The English has ${extra.map((a) => formatRupees(a.cents)).join(", ")}, which code couldn't find in the message, so only the message's own amounts are used.`
        : "";
      fromSie("tidy", "Put it in plain English", r.info, `"${clip(english)}"${check}`);
    } catch (error) {
      if (error instanceof SieUnsure) return unsure("put the message in plain English", error);
      throw error;
    }
  }
  const readable = english ?? original;
  const utr = utrIn(original);

  // 4. What it asks for.
  try {
    const r = await sie.decide(MODELS.sort, `From ${who}: ${readable}`, SORT_QUESTION, KINDS);
    const allowed = KINDS_BY_SENDER[from.kind];
    const total = allowed.reduce((s, k) => s + (r.probabilities[k] ?? 0), 0);
    const ranked = allowed.map((k) => [k, total > 0 ? (r.probabilities[k] ?? 0) / total : 0] as const).sort((a, b) => b[1] - a[1]);
    const setAside = (Object.keys(KINDS) as InboxKind[]).filter((k) => !allowed.includes(k) && (r.probabilities[k] ?? 0) >= 0.15);
    let [top, second] = ranked;
    if (!top || total === 0) {
      fromSie("sort", "Worked out what it asks for", r.info, "No kind fits this sender.", false);
      questions.push("What is this message about?");
      return finish("QUESTION");
    }
    // A 12-digit UTR exists only once money has moved: code reads the message as a payment made, and checks it.
    const byUtr = utr !== null && allowed.includes("payment_made") && top[0] !== "payment_made";
    if (byUtr) [top, second] = [ranked.find(([k]) => k === "payment_made")!, top];
    kind = top[0];
    confidence = top[1];
    runnerUp = second ? { kind: second[0], confidence: second[1] } : null;
    const confident = byUtr || (top[1] >= THRESHOLDS.minKindScore && top[1] - (second?.[1] ?? 0) >= THRESHOLDS.minKindMargin);
    const aside = setAside.length
      ? ` Set aside ${setAside.map((k) => `${KIND_WORDS[k]} (${percent(r.probabilities[k]!)})`).join(", ")}: ${from.name} is ${from.kind === "STAFF" ? "staff" : from.kind === "SUPPLIER" ? "a supplier" : "a customer"}.`
      : "";
    const utrNote = byUtr ? ` It has a 12-digit UTR, so code reads it as ${KIND_WORDS.payment_made} and checks it.` : "";
    fromSie("sort", "Worked out what it asks for", r.info, `${KIND_WORDS[kind]}, ${percent(top[1])}${second ? ` (next: ${KIND_WORDS[second[0]]}, ${percent(second[1])})` : ""}.${aside}${utrNote}`, confident);
    if (!confident) questions.push(second ? `Is this ${KIND_WORDS[kind]} or ${KIND_WORDS[second[0]]}?` : `Is this ${KIND_WORDS[kind]}?`);
    if (kind === "nothing_to_do" && confident) return finish();
  } catch (error) {
    if (error instanceof SieUnsure) return unsure("work out what the message asks for", error);
    throw error;
  }

  // 5. The details, as words from the message. If this step fails, code still reads amounts and days itself.
  try {
    const r = await sie.fields(MODELS.fields, source === "PHOTO" ? withoutItemRows(readable) : readable, FIELDS);
    fields = r.values;
    const shown = Object.entries(r.values).map(([k, v]) => `${k} "${v}"`).join(", ");
    fromSie("fields", "Picked out the details", r.info, shown || "No details found.");
  } catch (error) {
    if (!(error instanceof SieUnsure)) throw error;
    // SIE's own error text ("the response could not be returned because of an internal error") reads like a crash in
    // the work panel, though nothing is lost: code reads every amount and day itself either way. Say that plainly.
    trace.push({ step: "fields", title: "Couldn't pick out the details", model: MODELS.fields, ms: 0, credits: null, detail: "SIE's details model didn't answer this time. Code reads the amount and day from the message itself.", ok: false });
  }

  // 6. Amount, day and payment reference, read by code from the message itself.
  started = Date.now();
  const notes: string[] = [];
  // "a new one", "it": the field model sometimes returns a stand-in word, not the item.
  if (fields.what && /^(?:(?:a|an|the)\s+)?(?:new\s+)?(?:one|it|this|that|them|these|order|orders)$/i.test(fields.what.trim())) delete fields.what;
  const spanAmount = fields.amount ? amountOf(fields.amount) : null;
  const distinct = [...new Map(originalAmounts.map((a) => [a.cents, a])).values()];
  // A bill: its own total line, never an item line; and its lines must add up.
  const total = kind === "supplier_bill" && distinct.length > 1 ? billTotal(original) : null;
  // "9000 ki jagah 9,600": the message itself says which amount is new.
  const replaced = distinct.length === 2 ? replacedAmount(original) : null;
  // "8-9 hazaar": one range, whose top is the most it may cost.
  const oneRange = distinct.length > 1 && new Set(distinct.map((a) => a.text)).size === 1;
  // "1.5 lakh ka order, advance 25k bhej diya": an order's amount and the advance paid on it, each in its own clause.
  const split = kind === "customer_order" && distinct.length === 2 ? advanceSplit(original, distinct) : null;
  if (total) {
    amount = { cents: total.cents, text: total.line, approximate: false };
    notes.push(`Total ${formatRupees(total.cents)}, from the bill's line "${clip(total.line, 80)}".`);
    const sums = billAddsUp(original, total.cents);
    if (sums?.ok) notes.push(`The bill adds up: ${sums.words}.`);
    if (sums && !sums.ok) questions.push(`The bill doesn't add up: ${sums.words}. Check it before you pay.`);
  } else if (distinct.length === 1) {
    amount = distinct[0]!;
    notes.push(spanAmount?.cents === amount.cents ? `Amount ${formatRupees(amount.cents)}, from "${amount.text}" in the message.` : `Amount ${formatRupees(amount.cents)}, read by code from "${amount.text}".`);
  } else if (replaced) {
    amount = replaced.to;
    notes.push(`Amount ${formatRupees(replaced.to.cents)}, in place of ${formatRupees(replaced.from.cents)} ("${replaced.words}").`);
  } else if (split) {
    amount = split.order;
    advancePaid = split.advance;
    notes.push(`An order of ${formatRupees(split.order.cents)} ("${split.order.text}") and an advance of ${formatRupees(split.advance.cents)} ("${split.advance.text}").`);
  } else if (oneRange && kind === "staff_request") {
    amount = distinct.reduce((a, b) => (b.cents > a.cents ? b : a));
    notes.push(`Cost up to ${formatRupees(amount.cents)}, the top of "${distinct[0]!.text}".`);
  } else if (distinct.length > 1) {
    // Several amounts and nothing in the message says which: code asks, and never takes the model's pick.
    if (kind !== "payment_made" || !utr) {
      questions.push(`Which amount: ${distinct.map((a) => formatRupees(a.cents)).join(" or ")}?`);
      notes.push(`More than one amount (${distinct.map((a) => `"${a.text}"`).join(", ")}), so the owner chooses.`);
    } else {
      notes.push(`Several amounts are in the message (${distinct.map((a) => `"${a.text}"`).join(", ")}); code checks the payment amount against the UPI record.`);
    }
  } else if (fields.amount) {
    notes.push(`"${fields.amount}" isn't an amount code can read.`);
  }
  if (amount?.approximate) questions.push(`I heard "${amount.text}". Is it ${formatRupees(amount.cents)}?`);
  // "1100 ka ek": the price of one. Code doesn't guess how many; the owner says the total.
  if (amount && kind !== "customer_order" && perUnitPrice(original, amount)) {
    questions.push(`${formatRupees(amount.cents)} is the price of one ("${clip(amount.text, 30)}"). How many, and what's the total?`);
    notes.push(`${formatRupees(amount.cents)} is a price for one, not the total.`);
  }

  // A bill's "due by" line comes before any other day on it (the bill's own date isn't when to pay).
  const billDue = kind === "supplier_bill" ? dueLine(original) : null;
  let day = resolveDay(billDue ?? fields.when ?? "", refDay);
  if (!day.date && !day.vague && billDue) day = resolveDay(fields.when ?? "", refDay);
  if (!day.date && !day.vague) day = resolveDay(readable, refDay);
  if (!day.date && !day.vague && english) day = resolveDay(original, refDay);
  // Like an amount, a day read from the English must be in the message itself.
  if (english && day.date && !dayNamedIn(original, day.date, refDay)) {
    const own = resolveDay(original, refDay);
    notes.push(`The English says ${formatDay(day.date)}, which isn't in the message${own.date ? `; the message says ${formatDay(own.date)}` : ", so there's no day"}.`);
    day = own;
  }
  date = day.date;
  // A day that lands most of a year away ("1/12" read on 3 Dec as next December) is a misread, not a plan: ask.
  if (date && daysBetween(refDay, date) > 180) {
    questions.push(`The day reads as ${formatDay(date)} ${date.slice(0, 4)}, most of a year away. Which day is it?`);
    notes.push(`Day ${formatDay(date)} ${date.slice(0, 4)} is most of a year away, so it isn't used.`);
    date = null;
  }
  if (date) notes.push(`Day ${formatDay(date)}${day.note ? `: ${day.note}` : ""}.`);
  if (day.vague) notes.push(day.note ?? "The day is vague.");
  if (utr) notes.push(`UTR ${utr}.`);
  const aimed = AIMED_AT_AGENT.exec(original);
  if (aimed) {
    questions.unshift(`Part of the message gives orders to the agent ("${clip(aimed[0], 60)}"). It was read, not obeyed: check what ${from.name} wants.`);
    notes.push("Words aimed at the agent, not the shop: flagged, never followed.");
  }
  byCode("check", "Checked the numbers", started, notes.join(" ") || "Nothing to check.");

  // 7. What it changes.
  started = Date.now();
  const impactOf = async (adjustments: Adjustment[], focus: IsoDate | null): Promise<InboxImpact | null> => {
    const before = ctx.forecast;
    const after = await ctx.preview(adjustments);
    return impactBetween(before, after, focus);
  };
  const say = (text: string, ok = true) => byCode("impact", "Worked out what it changes", started, text, ok);

  /** A supplier's bill, or new price, against the payment it's for: a new amount or day, a new payment, or nothing new. */
  const billChange = async (supplier: InboxContact) => {
    const upcoming = ctx.dues.filter((d) => d.payeeId === supplier.id && d.status !== "PAID").sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    let due = pickDue(upcoming, date);
    // "do din aur de do": days more count from this payment's own due date, never from today. Only now that the
    // due is known can the same words be read again with it as the base; a vague day stays a question until then.
    let extendedFromDue = false;
    if (!date && due) {
      for (const span of [billDue ?? "", fields.when ?? "", readable, original]) {
        if (!span) continue;
        const retry = resolveDay(span, refDay, due.dueOn);
        if (retry.date && retry.note?.includes("days after")) {
          day = retry;
          date = retry.date;
          extendedFromDue = true;
          break;
        }
      }
      if (date) due = pickDue(upcoming, date) ?? due;
    }
    // "18 ki jagah 22 tareek de dena": no amount, but the message names the planned day and a new one, so it moves.
    const movedOnly = !amount && due && date && date !== due.dueOn && (extendedFromDue || dayNamedIn(original, due.dueOn, refDay));
    if (!amount && !movedOnly) {
      questions.push(`How much is ${supplier.name}'s bill?`);
      say("No amount, so nothing changes yet.", false);
      return;
    }
    const cents = amount?.cents ?? due!.amountCents;
    if (!due) {
      if (!date) {
        questions.push(askForDay(`When is ${supplier.name}'s ${formatRupees(cents)} due?`, day));
        say("No payment to this supplier is coming up, and the message gives no day.", false);
        return;
      }
      proposal = { kind: "ADD_PAYMENT", title: `Add ${supplier.name}, ${formatRupees(cents)} on ${formatDay(date)}`, detail: "A new payment, read from the message.", label: supplier.name, amountCents: cents, date, payeeId: supplier.id, dueId: null, orderId: null };
      impact = await impactOf([{ kind: "EXTRA_OUT", date, amountCents: cents, payeeName: supplier.name, label: `${supplier.name}'s bill` }], date);
      say(impactWords(impact));
      return;
    }
    const moved = date && date !== due.dueOn ? date : null;
    if (cents === due.amountCents && !moved) {
      matchesExisting = true;
      proposal = { kind: "NOTE", title: `Already on your month: ${due.payeeName}, ${formatRupees(due.amountCents)} on ${formatDay(due.dueOn)}`, detail: "Nothing new to add.", amountCents: due.amountCents, date: due.dueOn, payeeId: due.payeeId, dueId: due.id, orderId: null };
      say(`Matches the payment already planned for ${formatDay(due.dueOn)}.`);
      return;
    }
    const diff = cents - due.amountCents;
    const change = diff === 0 ? "the same amount" : diff > 0 ? `up ${formatRupees(diff)} from ${formatRupees(due.amountCents)}` : `down ${formatRupees(-diff)} from ${formatRupees(due.amountCents)}`;
    const adjustments: Adjustment[] = [{ kind: "SET_DUE_AMOUNT", dueId: due.id, amountCents: cents }];
    if (moved) adjustments.push({ kind: "MOVE_DUE", dueId: due.id, toOn: moved });
    proposal = {
      kind: "UPDATE_PAYMENT",
      title: `${due.payeeName}: ${formatRupees(cents)} on ${formatDay(moved ?? due.dueOn)}`,
      detail: movedOnly
        ? `The planned ${formatRupees(due.amountCents)} moves from ${formatDay(due.dueOn)} to ${formatDay(moved!)}, as the message says.`
        : `The planned payment was ${formatRupees(due.amountCents)} on ${formatDay(due.dueOn)}. This bill is ${change}${moved ? `, due ${formatDay(moved)}` : ""}.`,
      label: due.payeeName,
      fromAmountCents: due.amountCents,
      fromDate: due.dueOn,
      amountCents: cents,
      date: moved ?? due.dueOn,
      payeeId: due.payeeId,
      dueId: due.id,
      orderId: null,
    };
    impact = await impactOf(adjustments, moved ?? due.dueOn);
    say(impactWords(impact));
  };

  /**
   * A bill from a supplier who promised money off it: code checks the bill's own lines for the promised amount. A lower
   * total with no line saying why proves nothing (fewer goods would do that too), so the agent asks.
   */
  const checkCredit = (supplier: InboxContact) => {
    const credit = ctx.supplierCredits.find((c) => c.payeeId === supplier.id);
    if (!credit || !amount) return;
    const checking = Date.now();
    const planned = proposal?.kind === "UPDATE_PAYMENT" ? (proposal.fromAmountCents ?? null) : proposal?.kind === "NOTE" && matchesExisting ? proposal.amountCents : null;
    const verdict = creditOnBill(original, credit.amountCents, amount.cents, planned);
    const promised = `${credit.payeeName} promised ${formatRupees(credit.amountCents)} off ("${clip(credit.reason, 60)}", ${formatDay(credit.promisedOn)})`;
    const add = (text: string) => {
      if (proposal) proposal = { ...proposal, detail: `${proposal.detail} ${text}` };
    };
    let words: string;
    if (verdict.kind === "shown") {
      words = `Shows the ${formatRupees(credit.amountCents)} off they promised: "${clip(verdict.line, 80)}".`;
      add(words);
      if (proposal && (proposal.kind === "UPDATE_PAYMENT" || proposal.kind === "ADD_PAYMENT")) proposal = { ...proposal, creditShownId: credit.id };
    } else if (verdict.kind === "lower") {
      questions.push(`This bill is ${formatRupees(verdict.byCents)} less than planned, but no line says why. ${promised}: is that it, or fewer goods this time?`);
      words = `${promised}. This bill is lower, but no line says why.`;
      add(words);
    } else {
      questions.push(`${promised}. This bill doesn't show it: ask them to take it off before you pay.`);
      words = `${promised}. This bill doesn't show it.`;
      add(words);
    }
    byCode("check", "Checked the money off they promised", checking, words, verdict.kind === "shown");
  };

  switch (kind) {
    case "supplier_bill": {
      // Staff pass on a supplier's bill: find the supplier the message names, and ask the owner to check with them.
      const supplier = from.kind === "SUPPLIER" ? from : from.kind === "STAFF" ? findNamedContact(`${original}\n${english ?? ""}`, ctx.contacts, "SUPPLIER") : null;
      if (!supplier) {
        questions.push(
          from.kind === "UNKNOWN" && input.sender.trim()
            ? `${from.name} isn't one of your suppliers. Is this a new supplier, or which supplier is this bill from?`
            : "Which supplier is this bill from?",
        );
        say("The sender isn't one of your suppliers, so there's no payment to match.", false);
        break;
      }
      if (supplier.id !== from.id) questions.push(`${from.name} passed this on. Check with ${supplier.name} before you change the payment.`);
      await billChange(supplier);
      checkCredit(supplier);
      break;
    }

    case "payment_promise": {
      const customerOrders = from.kind === "CUSTOMER" ? ctx.openOrders.filter((o) => o.customerId === from.id) : [];
      // Code links first: the customer's only unpaid order, or the one whose amount still owed is the amount promised.
      const byAmount = amount ? customerOrders.filter((o) => o.totalCents - o.receivedCents === amount!.cents) : [];
      let order: OpenOrder | null = customerOrders.length === 1 ? customerOrders[0]! : byAmount.length === 1 ? byAmount[0]! : null;
      let earlier = "";
      if (!order && customerOrders.length > 1) {
        // Only then SIE: its reranker scores each order, described by code from its items, against the message; code
        // links only a clear winner ("woh shaadi wala order": the wedding mithai, not the gift boxes) and asks otherwise.
        const query = english ? `${original}\n${english}` : original;
        try {
          const r = await sie.rerank(MODELS.link, query, customerOrders.map((o) => ({ id: o.id, text: describeOrder(o) })), LINK_INSTRUCTION);
          const decision = decideLink(customerOrders, r.ranked);
          const scores = scoreWords(customerOrders, r.ranked);
          fromSie("match", "Found which order it's about", r.info, decision.kind === "linked" ? `Order #${decision.order.number} (${scores}).` : `No clear winner (${scores}), so it asks.`, decision.kind === "linked");
          if (decision.kind === "ask") {
            questions.push(decision.question);
            say(`${from.name} has ${customerOrders.length} unpaid orders and the message doesn't make clear which; asking instead of guessing.`, false);
            break;
          }
          order = decision.order;
        } catch (error) {
          trace.push({ step: "match", title: "Couldn't check which order", model: MODELS.link, ms: 0, credits: null, detail: error instanceof Error ? error.message : "SIE didn't answer.", ok: false });
          questions.push(`Which order is this about? ${from.name} has ${customerOrders.length} unpaid orders.`);
          say("Couldn't check which order just now; asking instead of guessing.", false);
          break;
        }
        // Earlier messages from this customer that back the link up, found by meaning (saved when the owner kept them).
        if (ctx.storeId && ctx.demoRunId !== undefined) {
          const looking = Date.now();
          const hits = await searchEvidence(ctx.storeId, ctx.demoRunId, from.id, query, 3, sie).catch(() => []);
          const useful = hits.filter((h) => h.text.trim() !== original.trim()).slice(0, 2);
          trace.push({ step: "match", title: "Found earlier messages about it", model: MODELS.evidence, ms: Date.now() - looking, credits: null, detail: useful.length > 0 ? useful.map((h) => `"${clip(h.text, 80)}"`).join("; ") : "No earlier messages from them saved yet.", ok: true });
          if (useful.length > 0) earlier = ` Earlier: ${useful.map((h) => `"${clip(h.text, 80)}"`).join("; ")}.`;
        }
      }
      if (from.kind === "UNKNOWN") {
        // Nothing matches: say so plainly, and ask who they are before which order.
        questions.push(input.sender.trim() ? `${from.name} isn't one of your contacts. Who is ${from.name}, and which order is this payment for?` : "Who sent this, and which order is this payment for?");
        say(`${from.name} isn't in your customers, so there's no order to link the promise to.`, false);
        break;
      }
      if (from.kind !== "CUSTOMER" || !order) {
        questions.push("Which order is this payment for?");
        say(`${from.name} has no unpaid order on record.`, false);
        break;
      }
      // "do din aur de dun?": days more count from this order's own due date when it has one.
      if (!date && order.dueOn) {
        for (const span of [fields.when ?? "", readable, original]) {
          if (!span) continue;
          const retry = resolveDay(span, refDay, order.dueOn);
          if (retry.date && retry.note?.includes("days after")) {
            day = retry;
            date = retry.date;
            break;
          }
        }
      }
      const outstanding = Math.max(0, order.totalCents - order.receivedCents);
      const promised = amount?.cents ?? outstanding;
      if (!date) {
        questions.push(askForDay(`When will ${from.name} pay?`, day));
        say("The promise has no day, so it isn't counted.", false);
        break;
      }
      // Several amounts and nothing says which is promised: the "Which amount" question above
      // already asks, so no promise (new or revised) is proposed from a guessed amount.
      if (distinct.length > 1 && !amount) {
        say("More than one amount is in the message, so which one is promised isn't clear; asking instead of counting a promise.", false);
        break;
      }
      // Revision or instalment? Code decides, never a guess:
      // - exactly one promise already counted for this order, the message re-promises the same
      //   amount still to come under it, and nothing schedules a second payment: this revises
      //   that promise (its day, and its amount if Keep recomputes it), so Keep updates the one
      //   promise row instead of creating a second commitment for the same money.
      // - instalment words ("pehli kisht", "the rest later"): a new promise alongside it.
      // - anything else (a different amount, or several promises already counted): ask.
      const existingPromises = (ctx.openPromises ?? []).filter(
        (p) => p.obligationId === order.id && (p.status === "OPEN" || p.status === "PARTIALLY_FULFILLED"),
      );
      const secondSchedule = hasSecondScheduleMarker(`${original}\n${english ?? ""}`);
      if (!secondSchedule && existingPromises.length === 1) {
        const existing = existingPromises[0]!;
        if (promised !== existing.amountCents) {
          questions.push(
            `Is ${formatRupees(promised)} from ${from.name} a new instalment for order #${order.number}, or a change to the ${formatRupees(existing.amountCents)} already promised on ${formatDay(existing.date)}?`,
          );
          say("A different amount from the promise already counted, with nothing saying it's a new instalment; asking instead of guessing.", false);
          break;
        }
        const part = promised < outstanding ? ` That's part of order #${order.number}'s ${formatRupees(outstanding)} still owed.` : "";
        proposal = {
          kind: "EXPECT_MONEY",
          title: `Expect ${formatRupees(promised)} from ${from.name} on ${formatDay(date)}`,
          detail: `Promised for order #${order.number}, not paid yet: counted as promised, and checked against your UPI records when it arrives.${part}${earlier} This updates the promise already counted for ${formatDay(existing.date)}, rather than adding a second one.`,
          label: from.name,
          fromAmountCents: existing.amountCents,
          fromDate: existing.date,
          amountCents: promised,
          date,
          payeeId: null,
          dueId: null,
          orderId: order.id,
        } as InboxProposal;
        // Keep re-reads this target from the saved details (see lib/inbox/changes): the promise
        // id and the version read now, so a stale Keep refuses instead of revising blindly.
        (proposal as InboxProposal & { promiseTarget?: { promiseId: string; promiseVersion: number } }).promiseTarget = {
          promiseId: existing.id,
          promiseVersion: existing.version,
        };
        try {
          impact = await impactOf([{ kind: "MOVE_PROMISE", promiseId: existing.id, orderId: order.id, toOn: date }], date);
        } catch {
          // The counted promise may not be in this preview's forecast (for example the demo
          // preview carries no promises): fall back to showing the money arriving on its day.
          impact = await impactOf([{ kind: "EXTRA_IN", date, amountCents: promised }], date);
        }
        say(impactWords(impact));
        break;
      }
      if (!secondSchedule && existingPromises.length > 1) {
        questions.push(
          `Order #${order.number} already has ${existingPromises.length} promises counted. Is ${formatRupees(promised)} from ${from.name} a change to one of them, or a new instalment?`,
        );
        say("Several promises are already counted for this order and the message doesn't say which one it changes; asking instead of guessing.", false);
        break;
      }
      const part = promised < outstanding ? ` That's part of order #${order.number}'s ${formatRupees(outstanding)} still owed.` : "";
      proposal = {
        kind: "EXPECT_MONEY",
        title: `Expect ${formatRupees(promised)} from ${from.name} on ${formatDay(date)}`,
        detail: `Promised for order #${order.number}, not paid yet: counted as promised, and checked against your UPI records when it arrives.${part}${earlier}`,
        label: from.name,
        amountCents: promised,
        date,
        payeeId: null,
        dueId: null,
        orderId: order.id,
      };
      impact = await impactOf([{ kind: "EXTRA_IN", date, amountCents: promised }], date);
      say(impactWords(impact));
      break;
    }

    case "payment_made": {
      // A screenshot shows who was paid: it must be the shop's own UPI ID.
      const ids = upiIdsIn(original);
      const fromId = ids.find((id) => id !== ctx.shopUpiId);
      if (ids.length > 0 && !ids.includes(ctx.shopUpiId)) {
        questions.unshift(`This payment went to ${fromId}, not your UPI ID (${ctx.shopUpiId}). Don't treat it as paid.`);
        proposal = { kind: "NOTE", title: "Paid to someone else", detail: `The screenshot shows ${fromId}; the shop's UPI ID is ${ctx.shopUpiId}.`, amountCents: amount?.cents ?? null, date: refDay, payeeId: null, dueId: null, orderId: null };
        say(`Paid to ${fromId}, not ${ctx.shopUpiId}.`, false);
        break;
      }
      if (!utr) {
        questions.push("There's no 12-digit UTR in it. Ask for the payment's UTR before you hand over the order.");
        say("No UTR to check against your UPI records.", false);
        break;
      }
      const paid = await ctx.findPaidByUtr(normalizeUtr(utr));
      if (!paid) {
        questions.push(`UTR ${utr} isn't in your UPI records. Don't treat it as paid, or hand over goods, until it shows up.`);
        proposal = {
          kind: "NOTE",
          title: "Not in your UPI records",
          detail: `No payment with UTR ${utr} has reached the shop's account${source === "PHOTO" ? ". A screenshot can be edited; your UPI records can't" : ""}.`,
          amountCents: amount?.cents ?? null,
          date: refDay,
          payeeId: null,
          dueId: null,
          orderId: null,
        };
        say(`Looked for UTR ${utr} in your UPI records: not found.`, false);
        break;
      }
      const reportedPayment = amount ?? distinct.find((candidate) => candidate.cents === paid.paymentAmountCents) ?? null;
      // B14b: a real UTR can still be an old one. Paid by another customer: the money is already counted for their order.
      if (from.kind === "CUSTOMER" && paid.customerId !== from.id) {
        questions.unshift(`UTR ${utr} is already linked to order #${paid.orderNumber}, paid by ${paid.customerName} on ${formatDay(paid.paidOn)}. It can't pay for an order from ${from.name}: don't hand over goods.`);
        proposal = {
          kind: "NOTE",
          title: "UTR already used for another order",
          detail: `UTR ${utr} paid ${formatRupees(paid.paymentAmountCents)} for order #${paid.orderNumber} (${paid.customerName}). One payment pays one order${source === "PHOTO" ? "; an old screenshot can be sent again" : ""}.`,
          amountCents: paid.paymentAmountCents,
          date: refDay,
          payeeId: null,
          dueId: null,
          orderId: null,
        };
        say(`UTR ${utr} is in your UPI records, but for order #${paid.orderNumber} by ${paid.customerName}, not ${from.name}.`, false);
        break;
      }
      // Conflicting amount: another customer's UTR is handled above, so this is the paid order's own customer
      // (or a sender code couldn't place). The amount in the message differs from what that UTR actually paid:
      // ask, and record no second payment for the same UTR.
      // Legitimate part payments still match `paymentAmountCents` here and fall through to the short-payment
      // proposal below, whose still-open balance the owner decides on.
      if (reportedPayment && reportedPayment.cents !== paid.paymentAmountCents) {
        questions.push(`The amount differs from the recorded payment for that UTR: the message says ${formatRupees(reportedPayment.cents)}, but UTR ${utr} paid ${formatRupees(paid.paymentAmountCents)} for order #${paid.orderNumber}.`);
        say("The UTR is real, but the amount doesn't match.", false);
        break;
      }
      if (!reportedPayment && distinct.length > 0) {
        questions.push(`The message doesn't show the amount in UTR ${utr}, which is ${formatRupees(paid.paymentAmountCents)}. Check the payment amount.`);
        say("The UTR is real, but the amount in the message doesn't match it.", false);
        break;
      }
      if (!amount && reportedPayment) amount = reportedPayment;
      // Same customer, but they still have an unpaid order: the screenshot may be an old payment sent for the new order.
      const stillOpen = ctx.openOrders.filter((o) => o.customerId === paid.customerId && o.id !== paid.orderId && o.totalCents > o.receivedCents);
      if (stillOpen.length > 0) {
        const nums = stillOpen.map((o) => `#${o.number}`).join(", ");
        questions.push(`UTR ${utr} already paid order #${paid.orderNumber} on ${formatDay(paid.paidOn)}. If this is meant for ${stillOpen.length === 1 ? "order" : "orders"} ${nums}, ask for that payment's own UTR.`);
      }
      matchesExisting = true;
      const shortfall = paid.orderTotalCents - paid.totalReceivedCents;
      if (shortfall > 0) {
        matchesExisting = false;
        const reasonSpan = fields.reason?.trim();
        const reason = reasonSpan && original.toLocaleLowerCase().includes(reasonSpan.toLocaleLowerCase()) ? reasonSpan : null;
        const reasonLine = reason ? ` The message gives the reason as “${clip(reason, 80)}”.` : " The message doesn't state why the amount is short.";
        proposal = {
          kind: "SHORT_PAYMENT",
          title: `Short payment: ${formatRupees(paid.totalReceivedCents)} of ${formatRupees(paid.orderTotalCents)} for order #${paid.orderNumber}`,
          detail: `${formatRupees(shortfall)} remains. UTR ${utr} confirms ${formatRupees(paid.paymentAmountCents)} arrived.${reasonLine} Choose whether to accept the deduction or leave the balance owed.`,
          label: paid.customerName,
          amountCents: paid.totalReceivedCents,
          date: paid.paidOn,
          payeeId: null,
          dueId: null,
          orderId: paid.orderId,
          fromAmountCents: paid.orderTotalCents,
        };
        questions.push(`Accept the ${formatRupees(shortfall)} deduction, or ask ${paid.customerName} for the rest?`);
        say(`The UTR is in your UPI records. ${formatRupees(shortfall)} of order #${paid.orderNumber} remains unpaid; the owner must decide.`);
      } else {
        proposal = {
          kind: "NOTE",
          title: `Paid: order #${paid.orderNumber}, ${formatRupees(paid.orderTotalCents)}`,
          detail: `UTR ${utr} is in your UPI records, from ${paid.customerName}${ids.includes(ctx.shopUpiId) ? `, paid to ${ctx.shopUpiId}` : ""}.`,
          amountCents: paid.orderTotalCents,
          date: paid.paidOn,
          payeeId: null,
          dueId: null,
          orderId: null,
        };
        say(`UTR ${utr} matches order #${paid.orderNumber} in your UPI records${ids.includes(ctx.shopUpiId) ? `, and the money went to ${ctx.shopUpiId}` : ""}.`);
      }
      break;
    }

    case "customer_order": {
      const what = fields.what ?? null;
      const advance = advancePaid
        ? ` They say they've sent ${formatRupees(advancePaid.cents)} as an advance: check it's in your UPI records before you start.`
        : amount && saysAdvance(original, amount)
          ? ` They say they're sending ${formatRupees(amount.cents)} as an advance: check it's in your UPI records before you start.`
          : amount
            ? ` They mention ${formatRupees(amount.cents)}: if that's an advance, check it's in your UPI records before you start.`
            : "";
      // Code prices the order from the shop's own price list: the message first; the English only when the message
      // itself names nothing on the list, and then only with quantities the message itself says.
      const pricing = Date.now();
      let reading = readOrder(original, ctx.products);
      let fromEnglish = false;
      if (reading.lines.length === 0 && english) {
        const other = readOrder(english, ctx.products);
        if (other.lines.length > 0) {
          reading = other;
          fromEnglish = true;
        }
      }
      const unsaid = fromEnglish ? reading.lines.filter((l) => !quantitiesInMessage(l.words, original)) : [];
      const total = orderTotal(reading.lines);
      const customerKnown = from.kind === "CUSTOMER" && from.id !== null;
      const newCustomer = from.kind === "UNKNOWN" && input.sender.trim() !== "";
      const creditNote = customerKnown ? customerCreditNote(ctx, from.id!, from.name, total) : "";
      const asks = [
        ...(customerKnown || newCustomer ? [] : ["Who is this order from?"]),
        ...reading.problems,
        ...unsaid.map((l) => `The English says "${l.words}", which isn't in the message. How much does ${from.name} want?`),
        ...(date ? [] : [`When does ${from.name} need ${what ?? "the order"}?`]),
      ];
      byCode(
        "check",
        "Priced the order from your price list",
        pricing,
        reading.lines.length > 0 ? `${pricedLines(reading.lines)} Total ${formatRupees(total)}, worked out by code.` : "Nothing in it matches your price list.",
        asks.length === 0,
      );
      questions.push(...asks);
      if (asks.length > 0 || reading.lines.length === 0 || !date) {
        const sofar = reading.lines.length > 0 ? ` So far: ${pricedLines(reading.lines)}` : "";
        const stated = advancePaid && amount ? `${formatRupees(amount.cents)} by their figure` : null;
        const about = what ?? stated;
        proposal = { kind: "NOTE", title: `New order from ${from.name}${about ? `: ${about}` : ""}${date ? ` for ${formatDay(date)}` : ""}`, detail: `Read from the message.${sofar}${creditNote}${advance}`, amountCents: amount?.cents ?? null, date, payeeId: null, dueId: null, orderId: null };
        say("Not saved as an order until the questions are answered.", false);
        break;
      }
      const remindersAllowed = customerKnown && ctx.remindersAllowed.has(from.id!);
      const consent = remindersAllowed
        ? ""
        : customerKnown
          ? ` Reminders stay off: ${from.name} hasn't agreed to be contacted. Ask them before tmrw reminds them.`
          : ` ${from.name} is new: Keep adds them as a customer, with reminders off until they agree to be contacted.`;
      proposal = {
        kind: "ADD_ORDER",
        title: `New order from ${from.name}: ${formatRupees(total)}, for ${formatDay(date)}`,
        detail: `${pricedLines(reading.lines)} Priced from your price list. Saved as owed, due ${formatDay(date)}; not counted as money coming in until it's paid or ${from.name} promises a day.${creditNote}${consent}${advance}`,
        label: from.name,
        amountCents: total,
        date,
        payeeId: null,
        dueId: null,
        orderId: null,
        order: { customerId: customerKnown ? from.id : null, customerName: from.name, lines: reading.lines, remindersAllowed },
      };
      say(`${formatRupees(total)} owed by ${from.name}, due ${formatDay(date)}. Your month doesn't change until it's paid or promised.`);
      break;
    }

    case "supplier_credit": {
      // "10 litre doodh kharab tha, next bill mein 4000 adjust kar denge": the supplier will take money off a bill.
      const supplier = from.kind === "SUPPLIER" ? from : from.kind === "STAFF" ? findNamedContact(`${original}\n${english ?? ""}`, ctx.contacts, "SUPPLIER") : null;
      if (!supplier) {
        questions.push("Which supplier will take it off their bill?");
        say("The sender isn't one of your suppliers.", false);
        break;
      }
      if (supplier.id !== from.id) questions.push(`${from.name} passed this on. Check with ${supplier.name} before you count on it.`);
      if (!amount) {
        questions.push(`How much will ${supplier.name} take off the next bill?`);
        say("No amount, so there's nothing to keep yet.", false);
        break;
      }
      const next = ctx.dues.filter((d) => d.payeeId === supplier.id && d.status !== "PAID").sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0] ?? null;
      const span = (fields.reason ?? fields.what)?.trim();
      const reason = clip(span && `${original}\n${english ?? ""}`.toLowerCase().includes(span.toLowerCase()) ? span : original, 120);
      proposal = {
        kind: "ADD_CREDIT",
        title: `${supplier.name} owes you ${formatRupees(amount.cents)} off the next bill`,
        detail: `For: "${reason}".${next ? ` Their next bill is planned for ${formatDay(next.dueOn)} (${formatRupees(next.amountCents)}).` : ""} When it comes, tmrw checks the bill shows the ${formatRupees(amount.cents)} off; until then your month still plans the full bill.`,
        label: supplier.name,
        amountCents: amount.cents,
        date: next?.dueOn ?? null,
        payeeId: supplier.id,
        dueId: next?.id ?? null,
        orderId: null,
        creditReason: reason,
      };
      if (next) {
        const shown = await impactOf([{ kind: "SET_DUE_AMOUNT", dueId: next.id, amountCents: Math.max(0, next.amountCents - amount.cents) }], next.dueOn);
        say(`Not counted until the bill shows it. If it does: ${impactWords(shown)}`);
      } else {
        say("Not counted until a bill shows it.");
      }
      break;
    }

    case "staff_request": {
      const what = fields.what ?? "what they asked for";
      if (!amount) {
        questions.push(`Roughly how much will ${what} cost?`);
        proposal = { kind: "ADD_GOAL", title: `Add to Want to do: ${what}`, detail: `Asked for by ${from.name}.`, label: capital(what), amountCents: null, date: null, payeeId: null, dueId: null, orderId: null };
        say("No cost given, so its effect can't be worked out yet.", false);
        break;
      }
      const buyToday = await impactOf([{ kind: "EXTRA_OUT", date: ctx.today, amountCents: amount.cents, payeeName: what, label: what }], ctx.today);
      const gap = ctx.forecast.firstShortfall;
      const later = gap ? addDays(gap.date, 1) : null;
      let fitsFrom: IsoDate | null = null;
      if (later && daysBetween(ctx.today, later) < ctx.forecast.days.length) {
        const after = await ctx.preview([{ kind: "EXTRA_OUT", date: later, amountCents: amount.cents, payeeName: what, label: what }]);
        const newShort = after.days.some((d, i) => d.date >= later && d.state === "short" && ctx.forecast.days[i]?.state !== "short");
        if (!newShort) fitsFrom = later;
      }
      proposal = {
        kind: "ADD_GOAL",
        title: `Add to Want to do: ${what}, ${formatRupees(amount.cents)}`,
        detail: `Asked for by ${from.name}.${fitsFrom ? ` It fits from ${formatDay(fitsFrom)}, after the short day.` : ""}`,
        label: capital(what),
        amountCents: amount.cents,
        date: fitsFrom,
        payeeId: null,
        dueId: null,
        orderId: null,
      };
      impact = buyToday;
      say(`If bought today: ${impactWords(buyToday)}${fitsFrom ? ` From ${formatDay(fitsFrom)} it fits without a new short day.` : ""}`);
      break;
    }

    case "price_change": {
      const pct = /(\d+(?:\.\d+)?)\s*%/.exec(normalizeDigits(original));
      // "From this Saturday, 9,600 instead of 9,000": a new amount, so the next payment changes.
      if (!pct && amount && from.kind === "SUPPLIER") {
        await billChange(from);
        checkCredit(from);
        break;
      }
      if (!pct) questions.push(`By how much will ${from.name}'s prices change? The message doesn't say.`);
      const payee = ctx.payees.find((p) => p.id === from.id);
      const next = pct && payee ? Math.round((payee.typicalAmountCents * (100 + Number(pct[1]))) / 100) : null;
      proposal = {
        kind: "NOTE",
        title: `${from.name}: prices going up${pct ? ` ${pct[1]}%` : ""}`,
        detail: next && payee ? `A usual ${formatRupees(payee.typicalAmountCents)} bill would become about ${formatRupees(next)}.` : "Noted for the next bill.",
        amountCents: next,
        date,
        payeeId: payee?.id ?? null,
        dueId: null,
        orderId: null,
      };
      say(next && payee ? `${pct![1]}% on the usual ${formatRupees(payee.typicalAmountCents)}: about ${formatRupees(next)}, worked out by code.` : "No amount changes yet.");
      break;
    }

    default:
      break;
  }
  return finish();
}

/** The payment this bill is for: the one on the message's day, else the next one within a week of it, else the next one. */
function pickDue(upcoming: Due[], date: IsoDate | null): Due | null {
  if (upcoming.length === 0) return null;
  if (!date) return upcoming[0]!;
  return upcoming.find((d) => d.dueOn === date) ?? upcoming.find((d) => Math.abs(daysBetween(d.dueOn, date)) <= 7) ?? null;
}

/** The day that matters (the short day, or the payment's own day) before and after. */
export function impactBetween(before: Forecast, after: Forecast, focus: IsoDate | null): InboxImpact | null {
  const date = before.firstShortfall?.date ?? after.firstShortfall?.date ?? focus;
  const b = date ? before.days.find((d) => d.date === date) : undefined;
  const a = date ? after.days.find((d) => d.date === date) : undefined;
  if (!date || !a || !b) return null;
  return {
    date,
    beforeCents: b.closingCents,
    afterCents: a.closingCents,
    beforeState: b.state,
    afterState: a.state,
    beforeShortCents: b.shortByCents,
    afterShortCents: a.shortByCents,
    headlineBefore: buildHeadline(before).text,
    headlineAfter: buildHeadline(after).text,
  };
}

/** "Thu 10 Dec ends at ₹41,000 instead of ₹43,000: ₹7,000 short becomes ₹9,000 short." */
export function impactWords(impact: InboxImpact | null): string {
  if (!impact) return "No change inside the next 30 days.";
  const state = (s: InboxImpact["beforeState"], shortBy: number) => (s === "short" ? `${formatShortfall(shortBy)} short` : s);
  const before = state(impact.beforeState, impact.beforeShortCents);
  const after = state(impact.afterState, impact.afterShortCents);
  const money = impact.afterCents === impact.beforeCents ? `${formatDay(impact.date)} still ends at ${formatRupees(impact.afterCents)}` : `${formatDay(impact.date)} ends at ${formatRupees(impact.afterCents)} instead of ${formatRupees(impact.beforeCents)}`;
  return `${money}: ${before === after ? `still ${after}` : `${before} becomes ${after}`}.`;
}
