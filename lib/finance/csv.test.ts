import { describe, expect, it } from "vitest";
import { parseCsv, buildCsvPreview, guessColumns, parseStatementDate } from "./csv";

describe("parseCsv", () => {
  it("parses simple CSV", () => {
    const rows = parseCsv("a,b,c\n1,2,3\n4,5,6");
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
      ["4", "5", "6"],
    ]);
  });

  it("handles quoted fields with commas", () => {
    const rows = parseCsv('date,desc,amount\n2026-11-01,"Coffee, beans",12.50');
    expect(rows[1]).toEqual(["2026-11-01", "Coffee, beans", "12.50"]);
  });

  it("skips blank lines", () => {
    const rows = parseCsv("a,b\n1,2\n\n3,4\n");
    expect(rows.length).toBe(3);
  });
});

describe("buildCsvPreview", () => {
  it("validates dates and amounts, flags duplicates", () => {
    const text = "date,amount,description\n2026-11-01,100.00,Sale A\nbad-date,abc,Sale B\n2026-11-01,100.00,Sale A";
    const existing = new Set<string>();
    const preview = buildCsvPreview(text, { date: 0, amount: 1, description: 2 }, existing);
    expect(preview.headers).toEqual(["date", "amount", "description"]);
    expect(preview.rows.length).toBe(3);
    expect(preview.errorCount).toBe(1);
    expect(preview.duplicateCount).toBe(1);
    expect(preview.validCount).toBe(1);
  });

  it("infers direction from negative amounts", () => {
    const text = "date,amount\n2026-11-02,-50.00";
    const preview = buildCsvPreview(text, { date: 0, amount: 1 }, new Set());
    expect(preview.rows[0].direction).toBe("OUT");
    expect(preview.rows[0].amountCents).toBe(5000);
  });
});

describe("Indian statements", () => {
  it("reads day-first dates and refuses month-first ones", () => {
    expect(parseStatementDate("03/12/2026")).toBe("2026-12-03");
    expect(parseStatementDate("03-12-26")).toBe("2026-12-03");
    expect(parseStatementDate("3.12.2026")).toBe("2026-12-03");
    expect(parseStatementDate("03-Dec-2026")).toBe("2026-12-03");
    expect(parseStatementDate("3 December 2026")).toBe("2026-12-03");
    expect(parseStatementDate("2026-12-03")).toBe("2026-12-03");
    expect(parseStatementDate("12/31/2026")).toBeNull();
    expect(parseStatementDate("31/02/2026")).toBeNull();
  });

  const bankStatement = [
    "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance",
    '01/12/26,UPI-SHUBH VIVAH CATERERS,0001,01/12/26,,"48,000.00","1,23,000.00"',
    '02/12/26,NEFT-DOODHWALA DAIRY,0002,02/12/26,"60,000.00",,"63,000.00"',
    '02/12/26,BOTH FILLED,0003,02/12/26,"10.00","10.00","63,000.00"',
  ].join("\n");

  it("finds the columns from the header row, skipping the balance", () => {
    const headers = parseCsv(bankStatement)[0];
    expect(guessColumns(headers)).toEqual({ date: 0, description: 1, withdrawal: 4, deposit: 5 });
    expect(guessColumns(["Txn Date", "Description", "Amount (INR)", "Dr/Cr", "Balance"])).toEqual({
      date: 0,
      amount: 2,
      description: 1,
      direction: 3,
    });
    expect(guessColumns(["Name", "Phone"])).toBeNull();
  });

  it("reads separate withdrawal and deposit columns with lakh grouping", () => {
    const mapping = guessColumns(parseCsv(bankStatement)[0]);
    if (!mapping) throw new Error("expected a mapping");
    const preview = buildCsvPreview(bankStatement, mapping, new Set());
    const [caterer, dairy, both] = preview.rows;
    expect(caterer).toMatchObject({ occurredOn: "2026-12-01", direction: "IN", amountCents: 4_800_000, errors: [] });
    expect(dairy).toMatchObject({ occurredOn: "2026-12-02", direction: "OUT", amountCents: 6_000_000, errors: [] });
    expect(both.errors).toEqual(["Both withdrawal and deposit are filled in."]);
    expect(preview.validCount).toBe(2);
  });

  it("reads ₹, Rs. and Cr/Dr markers in a single amount column", () => {
    const text = [
      "Txn Date,Description,Amount",
      '03 Dec 2026,Counter sales UPI,"₹22,000.00 Cr"',
      '03-Dec-2026,Shop rent,"Rs. 35,000/- Dr"',
    ].join("\n");
    const preview = buildCsvPreview(text, { date: 0, description: 1, amount: 2 }, new Set());
    expect(preview.rows[0]).toMatchObject({ direction: "IN", amountCents: 2_200_000, category: "SALE" });
    expect(preview.rows[1]).toMatchObject({ direction: "OUT", amountCents: 3_500_000, category: "BILL" });
    expect(preview.errorCount).toBe(0);
  });
});
