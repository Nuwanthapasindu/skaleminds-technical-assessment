import readXlsxFile from "read-excel-file/node";
import { isValidDate } from "@/lib/leave-core";
import type { Issue, OpeningBalances, ParsedWorkbook } from "./types";
import { guardWorkbookBytes } from "./zip-guard";

const MAX_ROWS = 2000;
const MAX_TEXT = 300;
const HEADER_SCAN_ROWS = 25;

type Cell = string | number | boolean | Date | null | undefined;
type Row = Cell[];

// ---------------------------------------------------------------------------
// Cell helpers. Values only: formulas are never evaluated, and the formula
// result columns (balances) are never read at all.
// ---------------------------------------------------------------------------

/** Plain trimmed text; control characters stripped; length-capped. */
export function cellText(v: Cell): string {
  if (v === null || v === undefined) return "";
  let s: string;
  if (v instanceof Date) s = v.toISOString().slice(0, 10);
  else s = String(v);
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

export function normaliseHeader(v: Cell): string {
  return cellText(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Date cell -> YYYY-MM-DD using UTC parts, so no day ever shifts. */
export function cellDate(v: Cell): string | null {
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  }
  if (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 2_958_466) {
    return new Date(EXCEL_EPOCH + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
  }
  if (typeof v === "string") {
    const t = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t) && isValidDate(t)) return t;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Column mapping, by header name (so a reordered or extended sheet still works)
// ---------------------------------------------------------------------------

const EMPLOYEE_COLUMNS = {
  empNo: /^emp(loyee)? (no|number|id)$/,
  name: /^(employee )?name$/,
  department: /^department$/,
  team: /^team$/,
  designation: /^designation$/,
  reportingManager: /^reporting manager$/,
  location: /^location$/,
  joinDate: /^(join|joining) date$/,
  employmentType: /^employment type$/,
  email: /^(work )?e ?mail( address)?$/,
  annualEntitlement: /^annual entitlement$/,
  annualBf: /^annual b f/,
  annualTaken: /^annual taken$/,
  casualEntitlement: /^casual entitlement$/,
  casualTaken: /^casual taken$/,
  medicalEntitlement: /^medical entitlement$/,
  medicalTaken: /^medical taken$/,
  noPayTaken: /^no pay taken$/,
} as const;

const TEAM_COLUMNS = {
  department: /^department$/,
  team: /^team$/,
  manager: /^manager$/,
  location: /^location$/,
} as const;

type ColumnMap<K extends string> = Partial<Record<K, number>>;

function mapColumns<K extends string>(header: Row, spec: Record<K, RegExp>): ColumnMap<K> {
  const map: ColumnMap<K> = {};
  header.forEach((cell, index) => {
    const h = normaliseHeader(cell);
    if (!h) return;
    for (const key of Object.keys(spec) as K[]) {
      if (map[key] === undefined && spec[key].test(h)) map[key] = index;
    }
  });
  return map;
}

function findHeaderRow(rows: Row[], required: RegExp[]): number {
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN_ROWS); i++) {
    const headers = (rows[i] ?? []).map(normaliseHeader);
    if (required.every((re) => headers.some((h) => re.test(h)))) return i;
  }
  return -1;
}

function pickSheet(sheets: Array<{ sheet: string; data: Row[] }>, preferred: RegExp, headerReq: RegExp[]) {
  const named = sheets.find((s) => preferred.test(s.sheet.trim().toLowerCase()));
  if (named && findHeaderRow(named.data, headerReq) >= 0) return named;
  return sheets.find((s) => findHeaderRow(s.data, headerReq) >= 0);
}

function parseAsOf(sheet: { data: Row[] }): string | null {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  for (const row of sheet.data.slice(0, 6)) {
    for (const cell of row ?? []) {
      const m = /as at (\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9}) (\d{4})/i.exec(cellText(cell));
      if (!m) continue;
      const mi = months.indexOf(m[2]!.slice(0, 3).toLowerCase());
      if (mi < 0) continue;
      const iso = `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
      if (isValidDate(iso)) return iso;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export async function parseWorkbook(bytes: Uint8Array): Promise<ParsedWorkbook> {
  guardWorkbookBytes(bytes);

  let sheets: Array<{ sheet: string; data: Row[] }>;
  try {
    sheets = (await readXlsxFile(Buffer.from(bytes))) as Array<{ sheet: string; data: Row[] }>;
  } catch {
    throw new Error("The workbook could not be read. Make sure it is a valid .xlsx file.");
  }

  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const result: ParsedWorkbook = { asOf: null, employees: [], teams: [], hasOpening: false, errors, warnings };

  const empSheet = pickSheet(sheets, /leave balances|employees?|staff/, [/^emp(loyee)? (no|number|id)$/, /^(employee )?name$/]);
  if (!empSheet) {
    errors.push({ message: 'No employee sheet found. Expected a sheet with "Emp No" and "Employee Name" columns (e.g. "Leave Balances").' });
    return result;
  }

  result.asOf = parseAsOf(empSheet);
  const headerIdx = findHeaderRow(empSheet.data, [/^emp(loyee)? (no|number|id)$/, /^(employee )?name$/]);
  const cols = mapColumns(empSheet.data[headerIdx] ?? [], EMPLOYEE_COLUMNS);

  for (const required of ["empNo", "name", "department", "team", "reportingManager", "joinDate"] as const) {
    if (cols[required] === undefined) {
      errors.push({ sheet: empSheet.sheet, row: headerIdx + 1, message: `Missing required column for "${required}".` });
    }
  }
  if (errors.length) return result;

  const dataRows = empSheet.data.slice(headerIdx + 1);
  if (dataRows.length > MAX_ROWS) {
    errors.push({ sheet: empSheet.sheet, message: `More than ${MAX_ROWS} rows. Split the upload.` });
    return result;
  }

  const hasBalances = cols.annualTaken !== undefined || cols.casualTaken !== undefined || cols.medicalTaken !== undefined;
  result.hasOpening = hasBalances;

  const at = (row: Row, key: keyof typeof EMPLOYEE_COLUMNS): Cell => {
    const i = cols[key];
    return i === undefined ? null : row[i];
  };
  const amount = (row: Row, key: keyof typeof EMPLOYEE_COLUMNS, rowNo: number, required: boolean): number | null => {
    if (cols[key] === undefined) return required ? 0 : null;
    const v = at(row, key);
    if (v === null || v === undefined || v === "") return required ? 0 : null;
    const n = typeof v === "number" ? v : Number(String(v).trim());
    if (!Number.isFinite(n) || n < 0 || n > 400 || Math.round(n * 2) !== n * 2) {
      errors.push({ sheet: empSheet.sheet, row: rowNo, message: `"${key}" must be a number of days in half-day steps (found "${cellText(v)}").` });
      return required ? 0 : null;
    }
    return n;
  };

  dataRows.forEach((row, i) => {
    const rowNo = headerIdx + 2 + i;
    if (!row || row.every((c) => c === null || c === undefined || cellText(c) === "")) return;
    const empNo = cellText(at(row, "empNo")).toUpperCase();
    if (!empNo && !cellText(at(row, "name"))) return; // stray note row

    const joinRaw = at(row, "joinDate");
    const joinDate = cellDate(joinRaw);
    if (!joinDate) {
      errors.push({ sheet: empSheet.sheet, row: rowNo, message: `Join date could not be read for ${empNo || "this row"} ("${cellText(joinRaw)}").` });
    }

    let opening: OpeningBalances | null = null;
    if (hasBalances) {
      opening = {
        annualEntitlement: amount(row, "annualEntitlement", rowNo, false),
        annualBf: amount(row, "annualBf", rowNo, true) ?? 0,
        annualTaken: amount(row, "annualTaken", rowNo, true) ?? 0,
        casualEntitlement: amount(row, "casualEntitlement", rowNo, false),
        casualTaken: amount(row, "casualTaken", rowNo, true) ?? 0,
        medicalEntitlement: amount(row, "medicalEntitlement", rowNo, false),
        medicalTaken: amount(row, "medicalTaken", rowNo, true) ?? 0,
        noPayTaken: amount(row, "noPayTaken", rowNo, true) ?? 0,
      };
    }

    const email = cellText(at(row, "email"));
    result.employees.push({
      row: rowNo,
      empNo,
      name: cellText(at(row, "name")),
      department: cellText(at(row, "department")),
      team: cellText(at(row, "team")),
      designation: cellText(at(row, "designation")) || null,
      reportingManager: cellText(at(row, "reportingManager")) || null,
      location: cellText(at(row, "location")) || null,
      joinDate,
      employmentType: (cellText(at(row, "employmentType")) || "permanent").toLowerCase(),
      email: email ? email.toLowerCase() : null,
      opening,
    });
  });

  // Optional second sheet: department/team structure with each team's manager.
  const teamSheet = pickSheet(sheets, /^departments?$|structure/, [/^department$/, /^manager$/]);
  if (teamSheet && teamSheet !== empSheet) {
    const hIdx = findHeaderRow(teamSheet.data, [/^department$/, /^manager$/]);
    const tcols = mapColumns(teamSheet.data[hIdx] ?? [], TEAM_COLUMNS);
    teamSheet.data.slice(hIdx + 1).forEach((row, i) => {
      const rowNo = hIdx + 2 + i;
      const department = tcols.department === undefined ? "" : cellText(row?.[tcols.department]);
      const team = tcols.team === undefined ? "" : cellText(row?.[tcols.team]);
      if (!department || /^total\b/i.test(department) || !team) return; // totals and notes
      result.teams.push({
        row: rowNo,
        department,
        team,
        manager: tcols.manager === undefined ? null : cellText(row?.[tcols.manager]) || null,
        location: tcols.location === undefined ? null : cellText(row?.[tcols.location]) || null,
      });
    });
  } else {
    warnings.push({ message: 'No "Departments" sheet found; teams are created from the employee rows and have no manager recorded.' });
  }

  if (result.employees.length === 0 && errors.length === 0) {
    errors.push({ sheet: empSheet.sheet, message: "The employee sheet has no rows." });
  }
  return result;
}
