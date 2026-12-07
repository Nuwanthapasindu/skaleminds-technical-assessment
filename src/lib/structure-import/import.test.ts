import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { parseWorkbook } from "./parse";
import { validateWorkbook } from "./validate";
import { guardWorkbookBytes, UploadRejected } from "./zip-guard";
import type { DbContext } from "./types";

const REAL = path.resolve(__dirname, "../../../docs/Leave Balances 2026.xlsx");
const emptyDb: DbContext = { employees: [], departments: [], teams: [] };
const dbWithHr: DbContext = {
  employees: [{ id: 1, empNo: "EMP1002", name: "Ruwan Jayasinghe", email: null, accessRole: "hr_manager" }],
  departments: [],
  teams: [],
};

/** Build a minimal .xlsx from rows of text/number cells (inline strings). */
function makeXlsx(sheets: Record<string, (string | number | null)[][]>): Uint8Array {
  const names = Object.keys(sheets);
  const col = (i: number) => String.fromCharCode(65 + i);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}</Relationships>`,
    ),
  };
  names.forEach((n, si) => {
    const rows = sheets[n]!
      .map(
        (row, ri) =>
          `<row r="${ri + 1}">${row
            .map((v, ci) =>
              v === null
                ? ""
                : typeof v === "number"
                  ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
                  : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`,
            )
            .join("")}</row>`,
      )
      .join("");
    files[`xl/worksheets/sheet${si + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  return zipSync(files);
}

const HEADER = ["Emp No", "Employee Name", "Department", "Team", "Designation", "Reporting Manager", "Location", "Join Date"];
const gm = ["EMP1001", "Lalith Senaratne", "Management", "Management", "General Manager", null, "Head Office", "2019-09-28"];
const hr = ["EMP1002", "Ruwan Jayasinghe", "HR", "HR", "HR Manager", "Lalith Senaratne", "Head Office", "2019-08-01"];
const staff = (n: number, mgr: string | null = "Ruwan Jayasinghe") => [
  `EMP20${n}`, `Staff ${n}`, "HR", "HR", "Executive", mgr, "Head Office", "2020-01-15",
];
const sheetOf = (...rows: (string | number | null)[][]) => ({ "Leave Balances": [HEADER, ...rows] });

// The workbook holds employee data and is not committed; these run when you have a copy.
describe.skipIf(!existsSync(REAL))("real workbook (docs/Leave Balances 2026.xlsx)", () => {
  it("parses 130 employees in 8 departments and 13 teams with zero reconciliation differences", async () => {
    const parsed = await parseWorkbook(new Uint8Array(readFileSync(REAL)));
    expect(parsed.errors).toEqual([]);
    expect(parsed.employees).toHaveLength(130);
    expect(parsed.asOf).toBe("2026-11-30");
    expect(parsed.teams).toHaveLength(13);

    const { report, plan } = validateWorkbook(parsed, dbWithHr, "2026-12-07");
    expect(report.errors).toEqual([]);
    expect(plan).not.toBeNull();
    expect(report.counts.departments).toBe(8);
    expect(report.counts.teams).toBe(13);
    expect(report.counts.newEmployees).toBe(129); // EMP1002 already exists (bootstrap)
    expect(report.reconciliation?.checked).toBe(130);
    expect(report.reconciliation?.differences).toEqual([]);
  });

  it("reads join dates without a one-day shift", async () => {
    const parsed = await parseWorkbook(new Uint8Array(readFileSync(REAL)));
    const gmRow = parsed.employees.find((e) => e.empNo === "EMP1001")!;
    expect(gmRow.joinDate).toBe("2019-09-28"); // serial 43736
    expect(gmRow.reportingManager).toBeNull();
    expect(gmRow.opening).toMatchObject({ annualBf: 2, annualTaken: 13.5, casualTaken: 6, medicalTaken: 1 });
  });
});

describe("upload guard", () => {
  it("rejects empty, oversize and non-xlsx bytes", () => {
    expect(() => guardWorkbookBytes(new Uint8Array(0))).toThrow(UploadRejected);
    expect(() => guardWorkbookBytes(new Uint8Array(6 * 1024 * 1024))).toThrow(/larger/);
    expect(() => guardWorkbookBytes(new TextEncoder().encode("a,b,c\n1,2,3\n"))).toThrow(/not an Excel/);
    expect(() => guardWorkbookBytes(new TextEncoder().encode("PK\x03\x04garbage"))).toThrow(UploadRejected);
  });
  it("rejects macro-enabled and linked workbooks", () => {
    const macro = zipSync({ "xl/vbaProject.bin": strToU8("x"), "[Content_Types].xml": strToU8("x") });
    expect(() => guardWorkbookBytes(macro)).toThrow(/macros/);
    const linked = zipSync({ "xl/externalLinks/externalLink1.xml": strToU8("x") });
    expect(() => guardWorkbookBytes(linked)).toThrow(/links/);
  });
  it("rejects a high-ratio zip bomb by its declared size", () => {
    const bomb = zipSync({ "xl/worksheets/sheet1.xml": new Uint8Array(30 * 1024 * 1024) });
    expect(bomb.byteLength).toBeLessThan(5 * 1024 * 1024);
    expect(() => guardWorkbookBytes(bomb)).toThrow(/suspicious|large/);
  });
  it("parseWorkbook enforces the guard", async () => {
    await expect(parseWorkbook(new TextEncoder().encode("not a workbook"))).rejects.toThrow(UploadRejected);
  });
});

describe("generated workbooks", () => {
  const parse = (rows: (string | number | null)[][]) => parseWorkbook(makeXlsx(sheetOf(...rows)));

  it("accepts a small valid structure", async () => {
    const parsed = await parse([gm, hr, staff(1)]);
    const { report, plan } = validateWorkbook(parsed, emptyDb, "2026-12-07");
    expect(report.errors).toEqual([]);
    expect(plan?.employees).toHaveLength(3);
    expect(report.reconciliation).toBeNull(); // no balance columns
  });

  it("finds columns by header name, in any order", async () => {
    const wb = makeXlsx({
      "Leave Balances": [
        ["Join Date", "Reporting Manager", "Team", "Department", "Employee Name", "Emp No"],
        ["2019-09-28", null, "Management", "Management", "Lalith Senaratne", "EMP1001"],
      ],
    });
    const parsed = await parseWorkbook(wb);
    expect(parsed.errors).toEqual([]);
    expect(parsed.employees[0]).toMatchObject({ empNo: "EMP1001", name: "Lalith Senaratne", joinDate: "2019-09-28" });
  });

  it("reports a missing required column", async () => {
    const wb = makeXlsx({ "Leave Balances": [["Emp No", "Employee Name"], ["EMP1", "A"]] });
    const parsed = await parseWorkbook(wb);
    expect(parsed.errors.length).toBeGreaterThan(0);
  });

  it("blocks duplicate emp nos, unknown managers and bad dates", async () => {
    const parsed = await parse([
      gm,
      hr,
      staff(1),
      staff(1),
      ["EMP2002", "Lost Manager", "HR", "HR", "Exec", "Nobody Here", "HO", "2020-01-15"],
      ["EMP2003", "Bad Date", "HR", "HR", "Exec", "Ruwan Jayasinghe", "HO", "not a date"],
    ]);
    const { report, plan } = validateWorkbook(parsed, emptyDb, "2026-12-07");
    expect(plan).toBeNull();
    const text = report.errors.map((e) => e.message).join("\n");
    expect(text).toMatch(/appears twice/);
    expect(text).toMatch(/Nobody Here/);
    expect(text).toMatch(/Join date could not be read/);
  });

  it("blocks reporting-line loops and self-reporting", async () => {
    const a = ["EMP3001", "Alpha One", "HR", "HR", "Exec", "Beta Two", "HO", "2020-01-15"];
    const b = ["EMP3002", "Beta Two", "HR", "HR", "Exec", "Alpha One", "HO", "2020-01-15"];
    const self = ["EMP3003", "Gamma Three", "HR", "HR", "Exec", "Gamma Three", "HO", "2020-01-15"];
    const { report } = validateWorkbook(await parse([gm, hr, a, b, self]), emptyDb, "2026-12-07");
    const text = report.errors.map((e) => e.message).join("\n");
    expect(text).toMatch(/loop/);
    expect(text).toMatch(/cannot report to themselves/);
  });

  it("blocks a second GM, a GM with a manager, and an HR mismatch", async () => {
    const gm2 = ["EMP1099", "Another Gm", "Management", "Management", "General Manager", "Ruwan Jayasinghe", "HO", "2019-09-28"];
    const { report } = validateWorkbook(await parse([gm, hr, gm2]), dbWithHr, "2026-12-07");
    expect(report.errors.map((e) => e.message).join("\n")).toMatch(/More than one General Manager/);
    const otherHr = ["EMP1500", "Someone Else", "HR", "HR", "HR Manager", "Lalith Senaratne", "HO", "2019-08-01"];
    const r2 = validateWorkbook(await parse([gm, otherHr]), dbWithHr, "2026-12-07");
    expect(r2.report.errors.map((e) => e.message).join("\n")).toMatch(/differs from the signed-in HR account/);
  });

  it("neutralises control characters and keeps formula-looking text as plain text", async () => {
    const evil = ["EMP4001", "=HYPERLINK(\"http://x\")", "HR", "HR", "Exec", "Ruwan Jayasinghe", "HO", "2020-01-15"];
    const parsed = await parse([gm, hr, evil]);
    const e = parsed.employees.find((x) => x.empNo === "EMP4001")!;
    expect(e.name.startsWith("=")).toBe(true); // stored as text; exports must escape it
    expect(e.name).not.toMatch(/[\u0000-\u001f]/);
  });

  it("flags entitlement differences as blocking", async () => {
    const wb = makeXlsx({
      "Leave Balances": [
        ["Leave Balances 2026"],
        ["As at 30 Nov 2026"],
        [...HEADER, "Annual Entitlement", "Annual B/F from 2025", "Annual Taken", "Casual Entitlement", "Casual Taken", "Medical Entitlement", "Medical Taken", "No-pay Taken"],
        ["EMP1001", "Lalith Senaratne", "Management", "Management", "General Manager", null, "HO", "2019-09-28", 99, 0, 1, 7, 0, 7, 0, 0],
        ["EMP1002", "Ruwan Jayasinghe", "HR", "HR", "HR Manager", "Lalith Senaratne", "HO", "2019-08-01", 14, 0, 1, 7, 0, 7, 0, 0],
      ],
    });
    const parsed = await parseWorkbook(wb);
    expect(parsed.asOf).toBe("2026-11-30");
    const { report, plan } = validateWorkbook(parsed, emptyDb, "2026-12-07");
    expect(plan).toBeNull();
    expect(report.reconciliation?.differences).toEqual([
      { empNo: "EMP1001", name: "Lalith Senaratne", leaveType: "annual", computed: 14, workbook: 99 },
    ]);
  });
});
