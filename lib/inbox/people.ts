import type { InboxContact } from "@/types";

/**
 * Who a message is from, matched by code against the shop's own lists: suppliers and bills (payees), customers, and
 * staff. A model never decides this. The sender's name comes from WhatsApp (the forwarded message), so a match is a
 * whole name, or one distinctive word that belongs to exactly one contact ("Doodhwala" -> Doodhwala Dairy). Two
 * possible matches are no match: the agent asks.
 */

export interface Contact {
  kind: "SUPPLIER" | "CUSTOMER" | "STAFF";
  id: string;
  name: string;
  /** "Head halwai", "Wedding caterer", "Milk and khoya". */
  role: string | null;
}

/** Words that don't pick out one contact. */
const GENERIC = new Set([
  "ji", "bhai", "bhaiya", "bhaiyya", "didi", "sir", "madam", "shri", "shree", "mr", "mrs", "ms", "sahab", "saheb", "seth",
  "traders", "trader", "trading", "agency", "agencies", "enterprises", "store", "stores", "shop", "sweets", "and", "the",
  "co", "pvt", "ltd", "company", "caterers", "caterer", "services", "rent", "payment", "pay", "staff", "loan", "emi", "bill",
  "upi", "gst", "dairy", "from",
]);

function tokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const full = (name: string) => tokens(name).join(" ");

/** One letter added, dropped or changed: an OCR slip on a long word ("OODHWALA" for "Doodhwala"). */
function oneLetterApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * `ocr`: the name was read from a photo, where one letter of a long word can slip. Only words of 6 letters or more may
 * be one letter off, and only when exactly one contact fits, so short names ("Kamla" and "Sarla") stay exact.
 */
export function matchContact(sender: string, contacts: readonly Contact[], ocr = false): InboxContact {
  const name = sender.trim();
  const unknown: InboxContact = { kind: "UNKNOWN", id: null, name: name || "Someone" };
  if (!name) return unknown;
  const whole = full(name);
  const exact = contacts.filter((c) => full(c.name) === whole);
  if (exact.length === 1) return pick(exact[0]!);
  const words = [...new Set(tokens(name).filter((t) => t.length >= 3 && !GENERIC.has(t)))];
  if (words.length === 0) return unknown;
  // Every distinctive word the sender used must be in the contact's name: "Doodhwala bhaiya" is Doodhwala Dairy, but
  // "Kamla Devi" is not Sarla Devi, and "Pooja Gupta" is not Pooja Sharma. A wrong match puts money on the wrong person.
  const hits = contacts.filter((c) => {
    const own = new Set(tokens(c.name));
    return words.every((w) => own.has(w));
  });
  if (hits.length === 1 || !ocr) return hits.length === 1 ? pick(hits[0]!) : unknown;
  const near = contacts.filter((c) => {
    const own = tokens(c.name);
    return words.every((w) => own.some((t) => t === w || (w.length >= 6 && t.length >= 6 && oneLetterApart(w, t))));
  });
  return near.length === 1 ? pick(near[0]!) : unknown;
}

/** "Dairy" is generic in a sender's name (another dairy may write), but in a message it means the shop's own dairy. */
const NOT_A_NAME = new Set([...GENERIC].filter((w) => w !== "dairy"));

/**
 * A contact a message talks about ("dairy wale bhaiya bol rahe the": Doodhwala Dairy), when staff pass something on.
 * A word picks a contact only when exactly one contact of that kind has it; otherwise null, and the agent asks.
 */
export function findNamedContact(text: string, contacts: readonly Contact[], kind: Contact["kind"]): InboxContact | null {
  const words = new Set(tokens(text));
  const hits = contacts.filter((c) => c.kind === kind && tokens(c.name).some((t) => t.length >= 3 && !NOT_A_NAME.has(t) && words.has(t)));
  return hits.length === 1 ? pick(hits[0]!) : null;
}

function pick(c: Contact): InboxContact {
  return { kind: c.kind, id: c.id, name: c.name };
}

/**
 * "Mohan (staff, head halwai)", "Pooja Sharma (a customer, owes ₹360)": what code adds before the message for the
 * sorting model. `extra` is a fact from the shop's records.
 */
export function describeSender(contact: InboxContact, contacts: readonly Contact[], extra?: string | null): string {
  const role = contacts.find((c) => c.id === contact.id)?.role;
  const kind = { SUPPLIER: "a supplier", CUSTOMER: "a customer", STAFF: "staff", UNKNOWN: "someone not in the shop's lists" }[contact.kind];
  return `${contact.name} (${kind}${role ? `, ${role.toLowerCase()}` : ""}${extra ? `, ${extra}` : ""})`;
}
