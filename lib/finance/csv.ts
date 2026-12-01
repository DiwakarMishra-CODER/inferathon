import type { CsvColumnMapping, CsvImportPreview, CsvImportRow } from "./types";
import type { IsoDate } from "@/types";
import { isValidIsoDate } from "./validate";
import { rupeesToCents, stripCurrency } from "@/lib/shared/money";

/** Split a CSV text into rows of fields, honoring quoted fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let i = 0;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    if (row.length === 0 && field === "" && rows.length > 0) {
      // skip trailing empty line
    } else {
      // only push if row has content or not the very first empty
      if (row.length > 0 || field !== "") {
        if (row.length === 0) row.push(field);
        rows.push(row);
      }
    }
    row = [];
    field = "";
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      pushField();
      i++;
      continue;
    }
    if (ch === "\n") {
      pushField();
      pushRow();
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  // last field/row
  if (field !== "" || row.length > 0) {
    pushField();
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

function cell(row: string[], idx: number | undefined): string {
  if (idx === undefined || idx < 0 || idx >= row.length) return "";
  return row[idx].trim();
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * A statement date to YYYY-MM-DD. Indian statements write the day first: 03/12/2026, 03-12-26, 03.12.2026,
 * 03-Dec-2026, 3 December 2026. YYYY-MM-DD also works. Month-first US dates are not accepted, so 12/31/2026 is
 * refused rather than misread.
 */
export function parseStatementDate(raw: string): IsoDate | null {
  const s = raw.trim();
  if (isValidIsoDate(s)) return s;
  let day: number;
  let month: number | undefined;
  let year: number;
  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  const named = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2}|\d{4})$/.exec(s);
  if (numeric) {
    day = Number(numeric[1]);
    month = Number(numeric[2]);
    year = Number(numeric[3]);
  } else if (named) {
    day = Number(named[1]);
    month = MONTHS[named[2].slice(0, 3).toLowerCase()];
    year = Number(named[3]);
  } else {
    return null;
  }
  if (!month) return null;
  if (year < 100) year += 2000;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

/** A cell that holds no amount: empty, "-", or zero ("0", "0.00"). */
function isBlankAmount(raw: string): boolean {
  return /^(-|0+(\.0+)?)?$/.test(stripCurrency(raw));
}

/**
 * An amount cell to a number of rupees and, when the cell says so, a direction: "₹22,000.00 Cr" is money in,
 * "Rs. 35,000/- Dr" is money out, "-50.00" and "(50.00)" are money out.
 */
function parseAmountCell(raw: string): { rupees: number; direction: "IN" | "OUT" | null } | null {
  let v = stripCurrency(raw);
  let direction: "IN" | "OUT" | null = null;
  const marker = /(cr|dr)\.?$/i.exec(v);
  if (marker) {
    direction = marker[1].toLowerCase() === "cr" ? "IN" : "OUT";
    v = v.slice(0, marker.index);
  }
  if (v.startsWith("(") && v.endsWith(")")) v = "-" + v.slice(1, -1);
  if (!/^-?\d+(\.\d{1,2})?$/.test(v)) return null;
  const rupees = Number(v);
  return { rupees, direction: direction ?? (rupees < 0 ? "OUT" : null) };
}

function directionFromWord(word: string): "IN" | "OUT" | null {
  const up = word.toUpperCase().replace(/\.$/, "");
  if (["IN", "CR", "CREDIT", "DEPOSIT"].includes(up)) return "IN";
  if (["OUT", "DR", "DEBIT", "WITHDRAWAL", "PAYMENT"].includes(up)) return "OUT";
  return null;
}

/**
 * Guess which column is which from a statement's header row, so the owner doesn't have to. Knows the usual
 * Indian bank and UPI statement headings ("Txn Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Dr/Cr")
 * and ignores balance columns. Returns null when it can't find a date and an amount.
 */
export function guessColumns(headers: readonly string[]): CsvColumnMapping | null {
  const norm = headers.map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const find = (test: (h: string) => boolean) => {
    const i = norm.findIndex((h) => !h.includes("balance") && test(h));
    return i >= 0 ? i : undefined;
  };
  const date =
    find((h) => ["date", "txndate", "transactiondate", "trandate", "postingdate"].includes(h)) ??
    find((h) => h.includes("date"));
  const description = find((h) => ["narration", "description", "particulars", "details", "remarks"].some((w) => h.includes(w)));
  const withdrawal = find((h) => h.includes("withdrawal") || h.startsWith("debit") || h === "dr");
  const deposit = find((h) => h.includes("deposit") || h.startsWith("credit") || h === "cr");
  const direction = find((h) => ["drcr", "crdr", "type", "transactiontype", "direction"].includes(h));
  const amount = find((h) => h.includes("amount") || h === "amt");
  if (date === undefined) return null;
  if (withdrawal !== undefined || deposit !== undefined) {
    return { date, description, withdrawal, deposit };
  }
  if (amount === undefined) return null;
  return { date, amount, description, direction };
}

export function buildCsvPreview(
  text: string,
  mapping: CsvColumnMapping,
  existingKeys: Set<string>
): CsvImportPreview {
  const parsed = parseCsv(text);
  if (parsed.length === 0) {
    return { headers: [], rows: [], validCount: 0, duplicateCount: 0, errorCount: 0 };
  }
  const headers = parsed[0];
  const dataRows = parsed.slice(1);
  const seen = new Set<string>();
  const splitColumns = mapping.amount === undefined;
  const rows: CsvImportRow[] = dataRows.map((raw, idx) => {
    const errors: string[] = [];
    const dirRaw = mapping.direction !== undefined ? cell(raw, mapping.direction) : "";
    const descRaw = mapping.description !== undefined ? cell(raw, mapping.description) : "";
    const catRaw = mapping.category !== undefined ? cell(raw, mapping.category) : "";
    const payeeRaw = mapping.payee !== undefined ? cell(raw, mapping.payee) : "";

    const occurredOn = parseStatementDate(cell(raw, mapping.date));
    if (!occurredOn) errors.push("Invalid or missing date (use DD/MM/YYYY or YYYY-MM-DD).");

    let amountCents: number | null = null;
    let amountDirection: "IN" | "OUT" | null = null;
    if (!splitColumns) {
      const amount = parseAmountCell(cell(raw, mapping.amount));
      if (!amount) errors.push("Invalid or missing amount.");
      else {
        amountCents = rupeesToCents(Math.abs(amount.rupees));
        amountDirection = amount.direction;
      }
    } else if (mapping.withdrawal === undefined && mapping.deposit === undefined) {
      errors.push("Choose an amount column, or the withdrawal and deposit columns.");
    } else {
      const out = cell(raw, mapping.withdrawal);
      const inn = cell(raw, mapping.deposit);
      const outBlank = isBlankAmount(out);
      const inBlank = isBlankAmount(inn);
      if (!outBlank && !inBlank) errors.push("Both withdrawal and deposit are filled in.");
      else if (outBlank && inBlank) errors.push("Invalid or missing amount.");
      else {
        const amount = parseAmountCell(outBlank ? inn : out);
        if (!amount) errors.push("Invalid or missing amount.");
        else {
          amountCents = rupeesToCents(Math.abs(amount.rupees));
          amountDirection = outBlank ? "IN" : "OUT";
        }
      }
    }

    let direction: "IN" | "OUT" | null;
    if (splitColumns) {
      direction = amountDirection;
    } else if (dirRaw) {
      direction = directionFromWord(dirRaw);
      if (!direction) errors.push("Unknown direction value.");
    } else {
      direction = amountDirection ?? "IN";
    }

    const description = descRaw || "Imported transaction";
    const category = catRaw || (direction === "IN" ? "SALE" : "BILL");
    const payeeName = payeeRaw || null;

    let duplicate = false;
    if (occurredOn && amountCents !== null && direction) {
      const key = `${occurredOn}|${direction}|${amountCents}|${description.toLowerCase()}`;
      if (existingKeys.has(key) || seen.has(key)) duplicate = true;
      seen.add(key);
    }

    return {
      rowNumber: idx + 2,
      raw,
      occurredOn,
      amountCents,
      direction,
      description,
      category,
      payeeName,
      errors,
      duplicate,
      selected: errors.length === 0 && !duplicate,
    };
  });

  const validCount = rows.filter((r) => r.errors.length === 0 && !r.duplicate).length;
  const duplicateCount = rows.filter((r) => r.duplicate).length;
  const errorCount = rows.filter((r) => r.errors.length > 0).length;

  return { headers, rows, validCount, duplicateCount, errorCount };
}
