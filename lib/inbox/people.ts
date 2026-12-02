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

export function matchContact(sender: string, contacts: readonly Contact[]): InboxContact {
  const name = sender.trim();
  const unknown: InboxContact = { kind: "UNKNOWN", id: null, name: name || "Someone" };
  if (!name) return unknown;
  const whole = full(name);
  const exact = contacts.filter((c) => full(c.name) === whole);
  if (exact.length === 1) return pick(exact[0]!);
  const words = new Set(tokens(name).filter((t) => t.length >= 3 && !GENERIC.has(t)));
  if (words.size === 0) return unknown;
  const hits = contacts.filter((c) => tokens(c.name).some((t) => t.length >= 3 && !GENERIC.has(t) && words.has(t)));
  return hits.length === 1 ? pick(hits[0]!) : unknown;
}

function pick(c: Contact): InboxContact {
  return { kind: c.kind, id: c.id, name: c.name };
}

/** "Mohan (staff, head halwai)": what code adds before the message for the sorting model. */
export function describeSender(contact: InboxContact, contacts: readonly Contact[]): string {
  const role = contacts.find((c) => c.id === contact.id)?.role;
  const kind = { SUPPLIER: "a supplier", CUSTOMER: "a customer", STAFF: "staff", UNKNOWN: "someone not in the shop's lists" }[contact.kind];
  return `${contact.name} (${kind}${role ? `, ${role.toLowerCase()}` : ""})`;
}
