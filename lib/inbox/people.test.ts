import { describe, expect, it } from "vitest";
import { findNamedContact, matchContact, type Contact } from "./people";

const CONTACTS: Contact[] = [
  { kind: "SUPPLIER", id: "p_milk", name: "Doodhwala Dairy", role: null },
  { kind: "SUPPLIER", id: "p_ghee", name: "Ghee Shakkar Traders", role: null },
  { kind: "SUPPLIER", id: "p_gas", name: "Jwala Gas Agency", role: null },
  { kind: "CUSTOMER", id: "c_shubh", name: "Shubh Vivah Caterers", role: null },
  { kind: "CUSTOMER", id: "c_kavita", name: "Kavita Joshi", role: null },
  { kind: "CUSTOMER", id: "c_kavita2", name: "Kavita Sharma", role: null },
  { kind: "STAFF", id: "s_mohan", name: "Mohan", role: "Head halwai" },
];

describe("who sent it", () => {
  it("matches a whole name, or one word only one contact has", () => {
    expect(matchContact("Doodhwala Dairy", CONTACTS)).toEqual({ kind: "SUPPLIER", id: "p_milk", name: "Doodhwala Dairy" });
    expect(matchContact("Doodhwala bhaiya", CONTACTS).id).toBe("p_milk");
    expect(matchContact("Shubh Vivah", CONTACTS).id).toBe("c_shubh");
    expect(matchContact("Mohan ji", CONTACTS)).toEqual({ kind: "STAFF", id: "s_mohan", name: "Mohan" });
  });

  it("doesn't guess when a word fits two contacts, or only a generic word fits", () => {
    expect(matchContact("Kavita", CONTACTS).kind).toBe("UNKNOWN");
    expect(matchContact("Kavita Joshi", CONTACTS).id).toBe("c_kavita");
    expect(matchContact("Traders", CONTACTS).kind).toBe("UNKNOWN");
    expect(matchContact("Rohan Mehta", CONTACTS)).toEqual({ kind: "UNKNOWN", id: null, name: "Rohan Mehta" });
  });

  it("forgives one OCR slip in a long name on a photo, and nowhere else", () => {
    expect(matchContact("OODHWALA DAIRY", CONTACTS, true).id).toBe("p_milk");
    expect(matchContact("OODHWALA DAIRY", CONTACTS).kind).toBe("UNKNOWN");
    expect(matchContact("Doodhwalla Dairy", CONTACTS, true).id).toBe("p_milk");
    // Short names stay exact, and two slips are too many.
    expect(matchContact("Mohun", CONTACTS, true).kind).toBe("UNKNOWN");
    expect(matchContact("Odhwala Dairy", CONTACTS, true).kind).toBe("UNKNOWN");
  });

  it("never matches someone new to a contact who only shares a surname or first name", () => {
    expect(matchContact("Ritu Joshi", CONTACTS).kind).toBe("UNKNOWN");
    expect(matchContact("Kavita Gupta", CONTACTS).kind).toBe("UNKNOWN");
    expect(matchContact("Joshi", CONTACTS).id).toBe("c_kavita");
  });

  it("finds the supplier a message talks about, when staff pass it on", () => {
    expect(findNamedContact("Didi dairy wale bhaiya bol rahe the bill 63,000 hoga", CONTACTS, "SUPPLIER")?.id).toBe("p_milk");
    expect(findNamedContact("gas wale aaye the", CONTACTS, "SUPPLIER")?.id).toBe("p_gas");
    expect(findNamedContact("traders wale bol rahe the", CONTACTS, "SUPPLIER")).toBeNull();
  });
});
