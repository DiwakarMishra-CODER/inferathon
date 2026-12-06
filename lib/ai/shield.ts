import { isSieConfigured, liveSie, type PersonalSpan, type SieApi, type SieCallInfo } from "@/lib/sie";

/**
 * The privacy shield. Before any text goes to Gemini (a model outside the shop's control), personal details are
 * swapped for placeholders: names become PERSON_1, phone numbers PHONE_1, UPI IDs UPI_ID_1, emails EMAIL_1. SIE's PII
 * model (superlinked/pii-redact) finds the names, in Hindi, Hinglish and English. Code always hides phone numbers,
 * UPI IDs, emails and the names it already knows (the customer a reminder is for), so a slow or missing model never
 * lets those through. Gemini's answer gets the real values back before anyone sees it. Business names (Shubh Vivah
 * Caterers) aren't personal data, and stay.
 */

export const PII_MODEL = "superlinked/pii-redact";
/** Spans the model is less sure of than this are left as they are. */
const MIN_SCORE = 0.5;
/** The model can take about 20 seconds to wake after a quiet spell; Gemini never waits longer than this for it. */
const WAIT_MS = 5_000;
/** The model reads about 384 tokens; longer text is cut, and code still hides what it knows everywhere. */
const MAX_CHARS = 1_500;

export type PrivateKind = "PERSON" | "PHONE" | "UPI_ID" | "EMAIL";

const NOT_BEFORE = "(?<![\\p{L}\\p{M}\\p{N}_])";
const NOT_AFTER = "(?![\\p{L}\\p{M}\\p{N}_])";
/** An Indian mobile number: 10 digits starting 6 to 9, maybe split 5-5, maybe with +91. */
const PHONE = /(?<![\d])(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
/** name@handle: an email when the part after @ has a dot (gmail.com), else a UPI ID (okaxis, sim). */
const AT_ID = /[A-Za-z0-9._-]+@[A-Za-z0-9.-]*[A-Za-z0-9]/g;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const kindOfId = (id: string): PrivateKind => (id.split("@")[1]!.includes(".") ? "EMAIL" : "UPI_ID");

export class Shield {
  private readonly placeholderOf = new Map<string, string>();
  private readonly valueOf = new Map<string, string>();
  private readonly counts: Record<PrivateKind, number> = { PERSON: 0, PHONE: 0, UPI_ID: 0, EMAIL: 0 };

  /** Remembers a personal detail; the same value always gets the same placeholder. */
  remember(value: string, kind: PrivateKind): string {
    const v = value.trim();
    if (v.length < 3) return v;
    const known = this.placeholderOf.get(v);
    if (known) return known;
    const placeholder = `${kind}_${++this.counts[kind]}`;
    this.placeholderOf.set(v, placeholder);
    this.valueOf.set(placeholder, v);
    return placeholder;
  }

  /** The text with every personal detail swapped for its placeholder. Phone numbers and IDs are found by code here. */
  hide(text: string): string {
    let out = text.replace(PHONE, (m) => this.remember(m, "PHONE")).replace(AT_ID, (m) => this.remember(m, kindOfId(m)));
    const values = [...this.placeholderOf.keys()].sort((a, b) => b.length - a.length);
    for (const v of values) out = out.replace(new RegExp(`${NOT_BEFORE}${escape(v)}${NOT_AFTER}`, "gu"), this.placeholderOf.get(v)!);
    return out;
  }

  /** Every string inside a value (a tool's output, a JSON fact list), hidden. */
  hideDeep<T>(value: T): T {
    if (typeof value === "string") return this.hide(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.hideDeep(v)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.hideDeep(v)])) as T;
    return value;
  }

  /** The real values back, however the model wrote the placeholder: "PERSON_1", "[person_1]", "PERSON 1". */
  restore(text: string): string {
    return text.replace(/\[?\b(PERSON|PHONE|UPI_ID|EMAIL)[_ ](\d+)\b\]?/gi, (whole, kind: string, n: string) => this.valueOf.get(`${kind.toUpperCase()}_${n}`) ?? whole);
  }

  /** Every string inside a value, restored. */
  restoreDeep<T>(value: T): T {
    if (typeof value === "string") return this.restore(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.restoreDeep(v)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.restoreDeep(v)])) as T;
    return value;
  }

  hiddenCounts(): Readonly<Record<PrivateKind, number>> {
    return this.counts;
  }
}

export interface ShieldReport {
  /** The SIE model that found names, or null when it didn't answer (code still hid what it knows). */
  model: string | null;
  info: SieCallInfo | null;
  /** "Hidden from Gemini: 1 name and 1 phone number (superlinked/pii-redact on SIE)." */
  note: string;
}

/** The spans worth hiding: confident ones, overlaps merged, an ID trimmed to the ID itself ("UPI x@sim" is x@sim). */
export function spansToHide(spans: readonly PersonalSpan[]): { value: string; kind: PrivateKind }[] {
  const confident = spans.filter((s) => s.score >= MIN_SCORE && s.end > s.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: PersonalSpan[] = [];
  for (const s of confident) {
    const last = merged.at(-1);
    if (last && s.start < last.end) {
      // The same detail found twice: keep the tighter span for an ID, the longer one for a name.
      const id = /@/.test(s.text) && /@/.test(last.text);
      merged[merged.length - 1] = id ? (s.text.length < last.text.length ? s : last) : s.end - s.start > last.end - last.start ? s : last;
    } else merged.push(s);
  }
  return merged.flatMap((s) => {
    const label = s.label.toLowerCase();
    const id = s.text.match(AT_ID)?.[0];
    if (id) return [{ value: id, kind: kindOfId(id) }];
    if (/phone|mobile/.test(label)) return [{ value: s.text, kind: "PHONE" as const }];
    if (/person|name/.test(label)) return [{ value: s.text, kind: "PERSON" as const }];
    return [];
  });
}

function words(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function noteFor(shield: Shield, model: string | null): string {
  const c = shield.hiddenCounts();
  const parts = [
    c.PERSON ? words(c.PERSON, "name", "names") : null,
    c.PHONE ? words(c.PHONE, "phone number", "phone numbers") : null,
    c.UPI_ID ? words(c.UPI_ID, "UPI ID", "UPI IDs") : null,
    c.EMAIL ? words(c.EMAIL, "email", "emails") : null,
  ].filter(Boolean) as string[];
  const what = parts.length === 0 ? "nothing personal found" : parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return model ? `Hidden from Gemini: ${what} (${model} on SIE).` : `Hidden from Gemini: ${what} (by code; SIE's PII model didn't answer in time).`;
}

/**
 * A shield for one Gemini call. `known` names (the customer a reminder is for) are always hidden; SIE's PII model adds
 * any other names in `texts`. Never throws and never waits more than a few seconds: without SIE, code's part still runs.
 */
export async function shieldFor(texts: readonly string[], options: { known?: readonly string[]; sie?: SieApi | null; waitMs?: number } = {}): Promise<{ shield: Shield; report: ShieldReport }> {
  const shield = new Shield();
  for (const name of options.known ?? []) {
    shield.remember(name, "PERSON");
    const first = name.trim().split(/\s+/)[0];
    if (first && first !== name.trim()) shield.remember(first, "PERSON");
  }
  const sie = options.sie !== undefined ? options.sie : isSieConfigured() ? liveSie() : null;
  const text = texts.join("\n").slice(0, MAX_CHARS);
  let model: string | null = null;
  let info: SieCallInfo | null = null;
  if (sie && text.trim()) {
    try {
      const found = await Promise.race([
        sie.findPersonal(PII_MODEL, text),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), options.waitMs ?? WAIT_MS)),
      ]);
      if (found) {
        for (const s of spansToHide(found.spans)) shield.remember(s.value, s.kind);
        model = PII_MODEL;
        info = found.info;
      }
    } catch (error) {
      console.error("[ai] privacy shield: SIE's PII model failed:", error instanceof Error ? error.message : error);
    }
  }
  // Code's part: phone numbers and IDs in the texts are registered now, so the note counts them.
  for (const t of texts) shield.hide(t);
  return { shield, report: { model, info, note: noteFor(shield, model) } };
}
