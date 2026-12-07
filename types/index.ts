/**
 * Shared data shapes between modules. Modules talk to each other only through these types.
 * Shared types used across modules.
 *
 * Conventions (AGENTS.md section 9):
 * - Money is always integer cents (`Cents`). Never floats.
 * - Business dates are `IsoDate` strings ('YYYY-MM-DD') in the store's time zone.
 * - Timestamps (`IsoDateTime`) are ISO 8601 strings with an offset, used for audit trails only.
 */

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Money as an integer number of paise, 1/100 of a rupee: ₹90.00 is 9000. */
export type Cents = number;
/** A business date, 'YYYY-MM-DD', in the store's time zone. */
export type IsoDate = string;

// ---------------------------------------------------------------------------
// Promise Memory (lib/promises)
// ---------------------------------------------------------------------------

export type PromiseStatus = "OPEN" | "PARTIALLY_FULFILLED" | "FULFILLED" | "NOT_SEEN_YET" | "BROKEN" | "CANCELLED" | "SUPERSEDED";

export type PromiseRevisionType = "ORIGINAL" | "DATE_REVISION" | "AMOUNT_REVISION" | "SPLIT" | "CANCELLATION" | "PARTIAL_FULFILLMENT" | "MISSED_DEADLINE" | "LATE_SETTLEMENT" | "OWNER_CONFIRMATION" | "EVIDENCE_LINKED";

export interface PromiseRecord {
  id: string;
  storeId: StoreId;
  counterpartyId: string | null;
  counterpartyName: string;
  counterpartyType: "CUSTOMER" | "SUPPLIER" | "STAFF";
  obligationId: string | null;
  obligationType: "ORDER" | "DUE" | null;
  promisedAmountCents: Cents;
  promisedDate: IsoDate;
  status: PromiseStatus;
  version: number;
  sourceEvidence: string | null;
  sourceType: "INBOX" | "MANUAL" | "SYSTEM";
  createdAt: string;
  updatedAt: string;
}

export interface PromiseRevision {
  id: string;
  promiseId: string;
  storeId: StoreId;
  revisionType: PromiseRevisionType;
  previousAmountCents: Cents | null;
  newAmountCents: Cents | null;
  previousDate: IsoDate | null;
  newDate: IsoDate | null;
  reason: string | null;
  evidence: string | null;
  createdAt: string;
}

export interface SettlementRecord {
  id: string;
  storeId: StoreId;
  amountCents: Cents;
  method: "UPI" | "CASH" | "BANK_TRANSFER";
  transactionRef: string | null;
  sourceType: string;
  verified: boolean;
  evidence: string | null;
  occurredOn: IsoDate;
  createdAt: string;
}

export interface SettlementAllocationRecord {
  id: string;
  storeId: StoreId;
  settlementId: string;
  promiseId: string | null;
  obligationId: string | null;
  obligationType: "ORDER" | "DUE" | null;
  amountCents: Cents;
  createdAt: string;
}

export interface FinancialAdjustmentRecord {
  id: string;
  storeId: StoreId;
  type: "DISCOUNT" | "CREDIT_NOTE" | "DAMAGE_DEDUCTION" | "ACCEPTED_DEDUCTION";
  amountCents: Cents;
  obligationId: string | null;
  obligationType: "ORDER" | "DUE" | null;
  reason: string;
  approvedBy: string;
  approvedAt: string;
  createdAt: string;
}
/** An ISO 8601 timestamp with offset, e.g. '2026-11-05T10:42:00-05:00'. */
export type IsoDateTime = string;
/** One visitor's private copy of the demo store, e.g. 'st_3f9c2a71b0d4'. */
export type StoreId = string;

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface StoreSettings {
  storeId: StoreId;
  name: string;
  currency: "INR";
  timezone: string;
  /** The owner's comfort line. A day below it is "short". */
  minimumBalanceCents: Cents;
  /** A day at or above the minimum but within this margin of it is "tight". */
  tightMarginCents: Cents;
  /** Starting cash balance at the start of openingBalanceOn. */
  openingBalanceCents: Cents;
  openingBalanceOn: IsoDate;
  openingBalanceSource: string;
  /** Setup form answers. */
  whatYouSell: string;
  supplierPaymentMethod: "UPI" | "BANK_TRANSFER" | "CARD";
  busySeasons: string[];
  isDemo?: boolean;
}

export interface Product {
  id: string;
  storeId: StoreId;
  sku: string;
  name: string;
  description: string;
  priceCents: Cents;
  costCents: Cents;
}

export type OrderStatus = "ABANDONED" | "FAILED" | "PENDING" | "PARTIALLY_PAID" | "PAID" | "REFUNDED";

export interface Order {
  id: string;
  storeId: StoreId;
  number: number;
  customerId: string;
  customerName: string;
  status: OrderStatus;
  placedOn: IsoDate;
  totalCents: Cents;
  /** The payment fee, once paid: zero for UPI payments to a shop. */
  feeCents: Cents | null;
  /** What actually arrived after any fee, once paid. */
  netCents: Cents | null;
  failedAttempts: number;
  riskHold: boolean;
  upiRequestId: string | null;
  utr: string | null;
  simulated: boolean;
}

// ---------------------------------------------------------------------------
// Money out, forecast, fixes (lib/forecast, Person 3)
// ---------------------------------------------------------------------------

export type DayState = "covered" | "tight" | "short";
export type Confidence = "high" | "medium" | "low";
export type PayeeKind = "SUPPLIER" | "BILL" | "OWNER_TRANSFER" | "LOAN";

/** A known payment going out on a date. */
export interface Due {
  id: string;
  storeId: StoreId;
  payeeId: string;
  payeeName: string;
  /** How the item reads inside a sentence: "the supplier order", "rent". */
  label: string;
  kind: PayeeKind;
  dueOn: IsoDate;
  amountCents: Cents;
  /** How much of it the forecast says will be ready on the day. */
  readyCents: Cents;
  status: "SCHEDULED" | "PAID" | "MOVED" | "CANCELLED";
  /** Set when the payment was moved; the move itself is simulated. */
  movedFromOn: IsoDate | null;
  simulated: boolean;
  /** Taken automatically (a mandate), shown with ⚡. */
  autoDebit?: boolean;
  /** The owner said it can wait: not a must-pay. */
  optional?: boolean;
}

/** A payee found from payment history ("We think Doodhwala Dairy is paid about ₹60,000 every 10 days"). */
export interface RecurringPayee {
  id: string;
  storeId: StoreId;
  name: string;
  kind: PayeeKind;
  typicalAmountCents: Cents;
  cadence: { every: "DAYS"; days: number } | { every: "MONTH"; dayOfMonth: number } | { every: "WEEKS"; weeks: number; weekday: number };
  status: "DETECTED" | "CONFIRMED" | "DISMISSED";
  /** Plain sentence, e.g. "We think Doodhwala Dairy is paid about ₹60,000 every 10 days." */
  summary: string;
  nextDueOn: IsoDate | null;
}

export interface ForecastDay {
  date: IsoDate;
  isToday: boolean;
  openingCents: Cents;
  /** Expected sales for the day (weekday-based average), after any payment fees. */
  expectedInCents: Cents;
  /** Expected money left out because the order is on risk hold. */
  heldInCents: Cents;
  /** Known money out: the dues listed below. */
  knownOutCents: Cents;
  closingCents: Cents;
  state: DayState;
  /** 0 unless the day is short: minimum balance minus closing balance. */
  shortByCents: Cents;
  dues: Due[];
}

export interface Shortfall {
  date: IsoDate;
  amountCents: Cents;
  dueIds: string[];
  /** Plain words, e.g. "the supplier order and rent land the same day". */
  reason: string;
}

export interface Forecast {
  storeId: StoreId;
  asOf: IsoDate;
  /** Exactly 14 days, starting with today. */
  days: ForecastDay[];
  firstShortfall: Shortfall | null;
  confidence: Confidence;
  confidenceReason: string;
  minimumBalanceCents: Cents;
  tightMarginCents: Cents;
}

/** The one-sentence forecast that opens the home screen. Built by code, never by AI. */
export interface Headline {
  text: string;
  tone: DayState;
}

export type FixKind = "SET_ASIDE" | "MOVE_PAYMENT" | "GAP_LOAN";

/** One way to close a shortfall. At most three are offered. */
export interface FixOption {
  id: string;
  kind: FixKind;
  forDate: IsoDate;
  title: string;
  detail: string;
  /** Total money involved: set-aside total, moved payment, or loan amount. */
  amountCents: Cents;
  dailyAmountCents: Cents | null;
  days: number | null;
  dueId: string | null;
  moveToOn: IsoDate | null;
  loanFeeCents: Cents | null;
  repayOn: IsoDate | null;
  simulated: boolean;
  resultingClosingCents: Cents;
  resultingState: DayState;
}

/** Answer to "Can I afford $X on <date>?", calculated by code. */
export interface AffordabilityCheck {
  date: IsoDate;
  amountCents: Cents;
  affordable: boolean;
  balanceAfterOnDateCents: Cents;
  shortfallBefore: Shortfall | null;
  shortfallAfter: Shortfall | null;
}

// ---------------------------------------------------------------------------
// Proposals and the Margin Guard (lib/guard)
// ---------------------------------------------------------------------------

export type ActionType =
  | "SEND_REMINDER"
  | "SET_ASIDE"
  | "MOVE_PAYMENT"
  | "GAP_LOAN"
  | "PAY_SUPPLIER"
  | "REFUND"
  | "HOLD_ORDER"
  | "ASK_SUPPLIER";

export interface ActionParamsMap {
  SEND_REMINDER: { orderId: string; customerId: string; channel: "SIMULATED_OUTBOX" };
  SET_ASIDE: { dailyAmountCents: Cents; startOn: IsoDate; endOn: IsoDate; forDate: IsoDate };
  MOVE_PAYMENT: { dueId: string; fromOn: IsoDate; toOn: IsoDate };
  GAP_LOAN: { amountCents: Cents; feeCents: Cents; repayOn: IsoDate };
  PAY_SUPPLIER: { payeeId: string; dueId: string | null };
  REFUND: { orderId: string; utr: string | null };
  HOLD_ORDER: { orderId: string; riskFlagIds: string[] };
  ASK_SUPPLIER: { payeeId: string; dueId: string | null; message: string };
}

export type Proposer =
  | { kind: "AGENT"; agent: "RECOVERY" | "RISK" | "ASK" }
  | { kind: "OWNER" };

interface ProposalBase {
  id: string;
  storeId: StoreId;
  target: { kind: "ORDER" | "DUE" | "PAYEE" | "STORE"; id: string; label: string };
  /** The money the action moves or asks for (Guard rule 8). */
  amountCents: Cents;
  proposedBy: Proposer;
  /** `<demo run id>:<action type>:<target id>:<sequence>` (AGENTS.md section 4). */
  idempotencyKey: string;
  sequence: number;
  /** AI-drafted text, e.g. the reminder message. */
  draftText: string | null;
  createdAt: IsoDateTime;
  demoDate: IsoDate;
}

/** An action an agent or the owner wants. Nothing happens until the Guard decides. */
export type ActionProposal = {
  [K in ActionType]: ProposalBase & { type: K; params: ActionParamsMap[K] };
}[ActionType];

export type Decision = "APPROVE" | "ESCALATE" | "BLOCK";
export type RuleOutcome = "PASS" | "FAIL" | "N/A";
export type RuleId =
  | "ALREADY_PAID"
  | "CONSENT"
  | "CONTACT_FREQUENCY"
  | "RISK_HOLD"
  | "DUPLICATE"
  | "MINIMUM_BALANCE"
  | "SET_ASIDE_CAP"
  | "OWNER_APPROVAL"
  | "TOTAL_SPENDING";

export interface RuleResult {
  /** 1 to 9, as numbered in AGENTS.md section 4. */
  number: number;
  id: RuleId;
  name: string;
  outcome: RuleOutcome;
  /** What a FAIL of this rule produces. */
  onFail: "BLOCK" | "ESCALATE";
  /** Plain reason, e.g. "UPI shows request UPIREQ-1042-1 paid on Thu 3 Dec (UTR 412345678901)." */
  reason: string;
}

export interface GuardDecision {
  proposalId: string;
  decision: Decision;
  /** The lowest-numbered failing rule that produced the decision, or null for APPROVE. */
  headlineRule: RuleId | null;
  headlineReason: string;
  /** Always all 9 rules, in order. */
  rules: RuleResult[];
  paymentIdsChecked: string[];
  decidedAt: IsoDateTime;
  demoDate: IsoDate;
}

export type ReceiptEventKind =
  | "DECIDED"
  | "OWNER_APPROVED"
  | "OWNER_REJECTED"
  | "RECHECK_BLOCKED"
  | "EXECUTED"
  | "EXECUTION_FAILED";

export interface ReceiptEvent {
  kind: ReceiptEventKind;
  at: IsoDateTime;
  demoDate: IsoDate;
  detail: string;
  paymentIds: string[];
}

/** The append-only record of one Guard decision. Printed as a thermal receipt. */
export interface Receipt {
  id: string;
  storeId: StoreId;
  number: number;
  proposal: ActionProposal;
  decision: GuardDecision;
  events: ReceiptEvent[];
  paymentIds: { checked: string[]; created: string[] };
}

/** An item in the owner's approval inbox. */
export interface InboxItem {
  receipt: Receipt;
  status: "WAITING" | "APPROVED" | "REJECTED" | "DONE";
}

// ---------------------------------------------------------------------------
// Recovery (lib/recovery, Person 3)
// ---------------------------------------------------------------------------
export type RecoveryActionStatus = "PROPOSED" | "APPROVED" | "WAITING" | "ACCEPTED" | "REFUSED" | "EXPIRED" | "DONE";


export interface RecoveryCandidate {
  orderId: string;
  orderNumber: number;
  customerId: string;
  customerName: string;
  status: "ABANDONED" | "FAILED" | "PARTIALLY_PAID";
  amountCents: Cents;
  lastActivityOn: IsoDate;
  contactConsent: boolean;
  remindersSentLast48h: number;
}

/** One action inside a recovery plan (a reminder, a supplier ask, or a forecast fix). */
export interface RecoveryPlanAction {
  kind: "REMIND_CUSTOMER" | "ASK_SUPPLIER" | "SET_ASIDE" | "MOVE_PAYMENT" | "GAP_LOAN" | "COMBINED";
  label: string;
  amountCents: Cents;
  targetId: string | null;
  payeeId: string | null;
  orderId: string | null;
  dueId: string | null;
  simulated: boolean;
  requestedOn?: IsoDate | null;
  originalDueOn?: IsoDate | null;
  payeeName?: string | null;
}

/** One candidate way to recover from a shortfall, with its effect on the 30-day forecast. */
export interface RecoveryPlanOption {
  id: string;
  rank: number;
  title: string;
  detail: string;
  actions: RecoveryPlanAction[];
  shortDaysBefore: number;
  shortDaysAfter: number;
  minimumClosingBeforeCents: Cents;
  minimumClosingAfterCents: Cents;
  firstShortfallBefore: Shortfall | null;
  firstShortfallAfter: Shortfall | null;
  totalCostCents: Cents;
  simulated: boolean;
  score: number;
  reasons: string[];
  safe: boolean;
}

/** A candidate that was rejected, with the measurable reason. */
export interface RecoveryPlanRejection {
  id: string;
  title: string;
  reason: string;
}

/** The recovery planner's answer: ranked options, rejected alternatives, and whether any safe solution exists. */
export interface RecoveryPlan {
  storeId: StoreId;
  today: IsoDate;
  baseFirstShortfall: Shortfall | null;
  shortDaysBefore: number;
  minimumClosingBeforeCents: Cents;
  options: RecoveryPlanOption[];
  rejected: RecoveryPlanRejection[];
  noSafeSolution: boolean;
}

/** A reminder written to the simulated outbox after the Guard approves it. orderId is null for supplier messages. */
export interface OutboxMessage {
  id: string;
  storeId: StoreId;
  proposalId: string;
  orderId: string | null;
  to: string;
  subject: string;
  body: string;
  checkoutUrl: string;
  upiRequestId: string | null;
  sentAt: IsoDateTime;
  simulated: true;
}

/** A reminder drafted by AI (or a template when AI is down). Code inserts the link. */
export interface ReminderDraft {
  subject: string;
  body: string;
  source: "ai" | "template";
}

// ---------------------------------------------------------------------------
// Risk and alerts (lib/risk, Person 4)
// ---------------------------------------------------------------------------

export type RiskFlagKind = "UNUSUAL_AMOUNT" | "NEW_BUYER_BIG_ORDER" | "REPEATED_FAILED_ATTEMPTS";

export interface RiskFlag {
  id: string;
  storeId: StoreId;
  orderId: string;
  orderNumber: number;
  kind: RiskFlagKind;
  /** Plain words, e.g. "First order from this buyer, and 4 times the usual order size." */
  detail: string;
  amountCents: Cents;
  createdAt: IsoDateTime;
  held: boolean;
}

export type AlertKind = "PRICE_RISE" | "SLOW_WEEK" | "BELOW_MINIMUM";

export interface Alert {
  id: string;
  kind: AlertKind;
  title: string;
  detail: string;
  confidence: Confidence;
}

// ---------------------------------------------------------------------------
// Ask chat (lib/ai, Person 4)
// ---------------------------------------------------------------------------

/** A number the answer relies on. Always calculated by code, never by the model. */
export interface ChatFact {
  label: string;
  cents: Cents | null;
  date: IsoDate | null;
}

export interface ChatAnswer {
  question: string;
  answer: string;
  facts: ChatFact[];
  /** Names of the tools whose numbers the answer used, e.g. ["canAfford"]. */
  toolsUsed: string[];
  /** "fallback" when the AI call failed and the app answered from a template. */
  source: "ai" | "fallback";
  /** What the privacy shield hid from Gemini for this answer: "Hidden from Gemini: 1 name (superlinked/pii-redact on SIE)." */
  privacy?: string;
}

// ---------------------------------------------------------------------------
// UPI payments (simulated, lib/upi)
// ---------------------------------------------------------------------------

/** A UPI payment request: the link a customer opens to pay one order. */
export interface UpiRequestRef {
  id: string;
  status: "CREATED" | "PAID" | "FAILED" | "DECLINED";
  payUrl: string | null;
}

/** A completed UPI payment. The UTR is the bank's reference number for it. UPI payments to a shop carry no fee. */
export interface UpiPayment {
  requestId: string;
  utr: string;
  grossCents: Cents;
  feeCents: Cents;
  netCents: Cents;
}

// ---------------------------------------------------------------------------
// Demo copies (lib/demo, Person 3)
// ---------------------------------------------------------------------------

export interface DemoStoreStatus {
  storeId: StoreId;
  exists: boolean;
  demoRunId: string | null;
  createdAt: IsoDateTime | null;
  lastResetAt: IsoDateTime | null;
  counts: { products: number; orders: number; ledgerEntries: number; dues: number };
}

// ---------------------------------------------------------------------------
// The inbox agent (lib/inbox): a forwarded message, read by SIE models and checked by code
// ---------------------------------------------------------------------------

/** What a forwarded message is about. GLiNER2.5-Decide picks one, code checks it fits the sender. */
export type InboxKind =
  | "supplier_bill"
  | "payment_promise"
  | "payment_made"
  | "customer_order"
  | "staff_request"
  | "price_change"
  | "supplier_credit"
  | "nothing_to_do";

/**
 * The outcome, in the SIE cookbook's words. Nothing is changed until the owner keeps it.
 * CHECKS_PASSED: every value was read from the message and checked. QUESTION: something is missing, unsure or doesn't
 * match, and the question says what. MATCHES_EXISTING: the month already has it. NO_ACTION: nothing to do.
 */
export type InboxStatus = "CHECKS_PASSED" | "QUESTION" | "MATCHES_EXISTING" | "NO_ACTION";

/** Who sent it, matched against the shop's suppliers, customers and staff. */
export interface InboxContact {
  kind: "SUPPLIER" | "CUSTOMER" | "STAFF" | "UNKNOWN";
  id: string | null;
  name: string;
}

/** One step of the agent's work, shown on screen: what ran, which model, how long, what it cost. */
export interface InboxTraceStep {
  step: "read" | "tidy" | "sort" | "fields" | "check" | "match" | "impact";
  title: string;
  /** The SIE model, or null for a step done by code. */
  model: string | null;
  ms: number;
  /** SIE credits the call cost (1 credit = $0.00001), when SIE reported it. */
  credits: number | null;
  detail: string;
  ok: boolean;
}

/** One line of a WhatsApp order, priced by code from the shop's price list. */
export interface InboxOrderLine {
  productId: string;
  /** The product as the price list names it: "Kaju katli, 500 g". */
  productName: string;
  /** How many of the product's units: 2 kg of "Kaju katli, 500 g" is 4. */
  quantity: number;
  unitPriceCents: Cents;
  lineCents: Cents;
  /** The words in the message it came from: "2 kg kaju katli". */
  words: string;
}

/** A customer's order read from a message: who, what, priced by code. Kept, it becomes a real unpaid order. */
export interface InboxOrderDraft {
  /** The customer on record, or null for someone new (Keep adds them, with reminders off). */
  customerId: string | null;
  customerName: string;
  lines: InboxOrderLine[];
  /** Whether the customer agreed to payment reminders (Guard rule 2). New customers haven't. */
  remindersAllowed: boolean;
}

/** The change to the month the agent proposes. Kept or discarded by the owner. */
export interface InboxProposal {
  kind: "UPDATE_PAYMENT" | "ADD_PAYMENT" | "EXPECT_MONEY" | "ADD_GOAL" | "SHORT_PAYMENT" | "ADD_ORDER" | "ADD_CREDIT" | "NOTE";
  /** ADD_ORDER: the order to create when the owner keeps it. */
  order?: InboxOrderDraft;
  /** ADD_CREDIT: why the supplier will take money off, in their words ("10 litre doodh kharab tha"). */
  creditReason?: string;
  /** A supplier's bill that shows a credit they promised: keeping the bill marks that credit as shown. */
  creditShownId?: string;
  title: string;
  detail: string;
  /** The thing itself, for the month page: "Doodhwala Dairy", "New kadhai". */
  label?: string;
  /** UPDATE_PAYMENT: the planned payment as it was, so Keep can check nothing changed since. */
  fromAmountCents?: Cents | null;
  fromDate?: IsoDate | null;
  amountCents: Cents | null;
  date: IsoDate | null;
  payeeId: string | null;
  dueId: string | null;
  orderId: string | null;
}

/** What the change does to the short day: closing balance and state before and after. */
export interface InboxImpact {
  date: IsoDate;
  beforeCents: Cents;
  afterCents: Cents;
  beforeState: DayState;
  afterState: DayState;
  /** How far below the minimum the day is (0 unless short). */
  beforeShortCents: Cents;
  afterShortCents: Cents;
  /** The forecast's own headline before and after. */
  headlineBefore: string;
  headlineAfter: string;
}

export interface InboxResult {
  sender: string;
  source: "TEXT" | "VOICE" | "PHOTO";
  /** The words as they arrived (or as read from the voice note or photo). */
  original: string;
  /** The plain English version, when the message wasn't English. */
  english: string | null;
  kind: InboxKind | null;
  /** Probability of the chosen kind after code removed kinds that can't come from this sender. */
  confidence: number | null;
  runnerUp: { kind: InboxKind; confidence: number } | null;
  /** The spans the field model returned, word for word. */
  fields: Partial<Record<"amount" | "when" | "what" | "reference" | "reason", string>>;
  amountCents: Cents | null;
  date: IsoDate | null;
  from: InboxContact;
  status: InboxStatus;
  questions: string[];
  proposal: InboxProposal | null;
  impact: InboxImpact | null;
  trace: InboxTraceStep[];
  totalMs: number;
  totalCredits: number;
  /** The saved proposal the owner can keep or discard; null when there's nothing to keep (or no database). */
  changeId: string | null;
}

/** A change the inbox agent proposed, as saved: waiting, kept or discarded. */
export interface InboxChange {
  id: string;
  kind: "UPDATE_PAYMENT" | "ADD_PAYMENT" | "EXPECT_MONEY" | "ADD_GOAL" | "SHORT_PAYMENT" | "ADD_ORDER" | "ADD_CREDIT";
  status: "PROPOSED" | "KEPT" | "DISCARDED";
  title: string;
  detail: string | null;
  amountCents: Cents | null;
  date: IsoDate | null;
  sender: string | null;
  message: string | null;
  createdAt: IsoDateTime;
}

// ---------------------------------------------------------------------------
// Real WhatsApp (lib/whatsapp)
// ---------------------------------------------------------------------------
export type WhatsAppMessageKind = "TEXT" | "VOICE" | "PHOTO" | "OTHER";
export type WhatsAppMessageStatus = "READING" | "READ" | "FAILED" | "SKIPPED";

/** A message that reached the shop's WhatsApp number from the visitor's linked phone. */
export interface WhatsAppArrival {
  /** WhatsApp's own message id. */
  id: string;
  kind: WhatsAppMessageKind;
  status: WhatsAppMessageStatus;
  /** The shop contact the phone played when it arrived. */
  playsAs: string;
  text: string | null;
  /** Why it wasn't read, in plain words. */
  note: string | null;
  /** The agent's reading, with every step, once READ. */
  result: InboxResult | null;
  receivedAt: string;
}

/** What /inbox shows about real WhatsApp for this visitor's copy. */
export interface WhatsAppView {
  /** The shop's WhatsApp number, as visitors type it. */
  number: string;
  /** Twilio's sandbox: what a phone sends once before anything else ("join happy-tiger"). Null on Meta. */
  joinPhrase: string | null;
  /** The contact the visitor's phone plays, once they've asked for a code. */
  playsAs: string | null;
  linked: boolean;
  /** "K7Q2MP", while it still works. */
  code: string | null;
  codeExpiresAt: string | null;
  messages: WhatsAppArrival[];
}

// ---------------------------------------------------------------------------
// Evidence retrieval (lib/search): stored embeddings of messages and notes
// ---------------------------------------------------------------------------
export interface MessageEmbedding {
  id: string;
  storeId: StoreId;
  demoRunId: string | null;
  sourceKind: string;
  sourceId: string;
  counterpartyId: string | null;
  counterpartyKind: string | null;
  text: string;
  embedding: number[];
  model: string;
  /** When the message itself was sent (ISO string), as opposed to when it was indexed; null when unknown. */
  occurredAt: string | null;
  createdAt: string;
}
