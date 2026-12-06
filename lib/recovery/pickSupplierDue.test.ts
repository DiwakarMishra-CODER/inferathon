import { describe, expect, it } from "vitest";
import { pickSupplierDue, type SupplierDueCandidate } from "./index";

/** A supplier ask can be about a stored Due or about a forecast-projected due (a DETECTED payee such as milk). */

const milk = (dueOn: string, status = "SCHEDULED"): SupplierDueCandidate => ({
  id: `payee_milk_due_${dueOn}`,
  payeeId: "payee_milk",
  amountCents: 60_000_00,
  dueOn,
  status,
});
const ghee: SupplierDueCandidate = { id: "due_ghee_2026-12-18", payeeId: "payee_ghee", amountCents: 42_000_00, dueOn: "2026-12-18", status: "SCHEDULED" };
const projected = [milk("2026-12-20"), milk("2026-12-10"), milk("2026-12-30"), ghee, milk("2026-11-30", "PAID")];

describe("pickSupplierDue", () => {
  it("prefers a stored Due over projected dues", () => {
    expect(pickSupplierDue(ghee, projected, "payee_ghee", "payee_milk_due_2026-12-10")).toBe(ghee);
  });

  it("finds a projected due by its planner id (the milk bill)", () => {
    const picked = pickSupplierDue(null, projected, "payee_milk", "payee_milk_due_2026-12-10");
    expect(picked).toMatchObject({ id: "payee_milk_due_2026-12-10", amountCents: 60_000_00, dueOn: "2026-12-10" });
  });

  it("uses the earliest unpaid projected due when no due id is given", () => {
    expect(pickSupplierDue(null, projected, "payee_milk", null)?.dueOn).toBe("2026-12-10");
  });

  it("never picks a paid or another supplier's due", () => {
    expect(pickSupplierDue(null, projected, "payee_milk", "payee_milk_due_2026-11-30")).toBeNull();
    expect(pickSupplierDue(null, projected, "payee_milk", "due_ghee_2026-12-18")).toBeNull();
    expect(pickSupplierDue(null, projected, "payee_unknown", null)).toBeNull();
  });
});
