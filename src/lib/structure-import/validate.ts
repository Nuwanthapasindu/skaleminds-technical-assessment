import { entitlement, isValidDate, type EmploymentType } from "@/lib/leave-core";
import type {
  DbContext,
  ImportPlan,
  ImportReport,
  Issue,
  ParsedEmployee,
  ParsedWorkbook,
  ReconciliationDiff,
} from "./types";

const EMP_NO_RE = /^[A-Za-z0-9-]{1,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const TOLERANCE = 0.01;
const MAX_ROWS = 2000;

const isGm = (e: { designation: string | null }) => e.designation?.toLowerCase() === "general manager";
const isHr = (e: { designation: string | null }) => e.designation?.toLowerCase() === "hr manager";

export function roleFor(e: { designation: string | null }): "gm" | "hr_manager" | "employee" {
  return isGm(e) ? "gm" : isHr(e) ? "hr_manager" : "employee";
}

/**
 * Pure validation of a parsed workbook against the current database state.
 * Returns the report to show HR, plus the plan to store when there are no
 * blocking errors.
 */
export function validateWorkbook(
  parsed: ParsedWorkbook,
  db: DbContext,
  fallbackAsOf: string,
): { report: ImportReport; plan: ImportPlan | null } {
  const errors: Issue[] = [...parsed.errors];
  const warnings: Issue[] = [...parsed.warnings];
  const emps = parsed.employees;
  const err = (e: ParsedEmployee, message: string) => errors.push({ row: e.row, message });

  if (emps.length > MAX_ROWS) errors.push({ message: `More than ${MAX_ROWS} employees in one upload.` });

  // --- identity ------------------------------------------------------------
  const seenEmpNo = new Map<string, number>();
  const seenEmail = new Map<string, string>();
  for (const e of emps) {
    if (!e.empNo) err(e, "Employee number is blank.");
    else if (!EMP_NO_RE.test(e.empNo)) err(e, `Employee number "${e.empNo}" may only contain letters, digits and "-" (max 20).`);
    else if (seenEmpNo.has(e.empNo.toLowerCase())) {
      err(e, `Employee number ${e.empNo} appears twice (also on row ${seenEmpNo.get(e.empNo.toLowerCase())}).`);
    } else seenEmpNo.set(e.empNo.toLowerCase(), e.row);

    if (!e.name) err(e, `Name is blank for ${e.empNo || "this row"}.`);
    else if (e.name.length > 150) err(e, "Name is longer than 150 characters.");
    if (!e.department) err(e, `Department is blank for ${e.empNo}.`);
    if (!e.team) err(e, `Team is blank for ${e.empNo}.`);
    if (e.employmentType !== "permanent" && e.employmentType !== "contract") {
      err(e, `Employment type must be "permanent" or "contract" (found "${e.employmentType}").`);
    }
    if (e.joinDate && !isValidDate(e.joinDate)) err(e, `Join date ${e.joinDate} is not a valid date.`);
    if (e.email) {
      if (!EMAIL_RE.test(e.email) || e.email.length > 254) err(e, `"${e.email}" is not a valid email address.`);
      else if (seenEmail.has(e.email)) err(e, `Email ${e.email} is used by ${seenEmail.get(e.email)} as well.`);
      else seenEmail.set(e.email, e.empNo);
    }
  }

  const existingByEmpNo = new Map(db.employees.map((x) => [x.empNo.toLowerCase(), x]));
  for (const e of emps) {
    if (!e.email) continue;
    const clash = db.employees.find((x) => x.email?.toLowerCase() === e.email && x.empNo.toLowerCase() !== e.empNo.toLowerCase());
    if (clash) err(e, `Email ${e.email} already belongs to ${clash.empNo}.`);
  }

  // --- reporting lines -------------------------------------------------------
  const fileByName = new Map<string, ParsedEmployee[]>();
  for (const e of emps) {
    const list = fileByName.get(e.name.toLowerCase()) ?? [];
    list.push(e);
    fileByName.set(e.name.toLowerCase(), list);
  }
  const dbByName = new Map<string, DbContext["employees"]>();
  for (const x of db.employees) {
    const list = dbByName.get(x.name.toLowerCase()) ?? [];
    list.push(x);
    dbByName.set(x.name.toLowerCase(), list);
  }

  /** Resolve a manager name to an emp no (file first, then existing records). */
  const resolveManager = (name: string): { empNo?: string; problem?: string } => {
    const inFile = fileByName.get(name.toLowerCase()) ?? [];
    if (inFile.length === 1) return { empNo: inFile[0]!.empNo };
    if (inFile.length > 1) return { problem: "is ambiguous (several employees share that name)" };
    const inDb = dbByName.get(name.toLowerCase()) ?? [];
    if (inDb.length === 1) return { empNo: inDb[0]!.empNo };
    if (inDb.length > 1) return { problem: "is ambiguous (several employees share that name)" };
    return { problem: "was not found" };
  };

  const managerOf = new Map<string, string | null>(); // empNo -> manager empNo
  for (const e of emps) {
    if (!e.reportingManager) {
      managerOf.set(e.empNo, null);
      continue;
    }
    const r = resolveManager(e.reportingManager);
    if (r.problem) {
      err(e, `Reporting manager "${e.reportingManager}" ${r.problem}.`);
      managerOf.set(e.empNo, null);
    } else if (r.empNo!.toLowerCase() === e.empNo.toLowerCase()) {
      err(e, `${e.empNo} cannot report to themselves.`);
      managerOf.set(e.empNo, null);
    } else {
      managerOf.set(e.empNo, r.empNo!);
    }
  }

  // Cycles: walk up each chain.
  const reported = new Set<string>();
  for (const e of emps) {
    const path = new Set<string>([e.empNo]);
    let cur = managerOf.get(e.empNo) ?? null;
    while (cur) {
      if (path.has(cur)) {
        if (!reported.has(e.empNo)) {
          err(e, `Reporting lines form a loop through ${cur}.`);
          path.forEach((p) => reported.add(p));
        }
        break;
      }
      path.add(cur);
      cur = managerOf.get(cur) ?? null;
    }
  }

  // --- GM and HR manager ---------------------------------------------------
  const gms = emps.filter(isGm);
  const hrs = emps.filter(isHr);
  if (gms.length > 1) errors.push({ message: `More than one General Manager in the file (${gms.map((g) => g.empNo).join(", ")}).` });
  if (hrs.length > 1) errors.push({ message: `More than one HR Manager in the file (${hrs.map((g) => g.empNo).join(", ")}).` });
  for (const g of gms) {
    if (g.reportingManager) err(g, "The General Manager must not have a reporting manager.");
  }
  const dbHr = db.employees.find((x) => x.accessRole === "hr_manager");
  if (hrs[0] && dbHr && dbHr.empNo.toLowerCase() !== hrs[0].empNo.toLowerCase()) {
    err(hrs[0], `The HR Manager in the file (${hrs[0].empNo}) differs from the signed-in HR account (${dbHr.empNo}).`);
  }
  if (!hrs[0] && !dbHr) errors.push({ message: "No HR Manager found in the file or the system." });
  const dbGm = db.employees.find((x) => x.accessRole === "gm");
  if (!gms[0] && !dbGm) warnings.push({ message: "No General Manager found. The GM's approvals and the HR manager's route need one." });
  for (const e of emps) {
    if (!e.reportingManager && !isGm(e) && !(isHr(e) && !gms[0] && !dbGm)) {
      warnings.push({ row: e.row, message: `${e.empNo} has no reporting manager, so their requests go to the HR manager.` });
    }
  }

  // --- teams -----------------------------------------------------------------
  const teamKey = (d: string, t: string) => `${d.toLowerCase()}|${t.toLowerCase()}`;
  const sheetTeams = new Map(parsed.teams.map((t) => [teamKey(t.department, t.team), t]));
  const seenTeamRow = new Map<string, number>();
  for (const t of parsed.teams) {
    const key = teamKey(t.department, t.team);
    if (seenTeamRow.has(key)) errors.push({ sheet: "Departments", row: t.row, message: `Team ${t.department} / ${t.team} is listed twice.` });
    seenTeamRow.set(key, t.row);
    if (t.manager) {
      const r = resolveManager(t.manager);
      if (r.problem) errors.push({ sheet: "Departments", row: t.row, message: `Manager "${t.manager}" of ${t.team} ${r.problem}.` });
    }
  }
  const usedTeams = new Map<string, { department: string; team: string; headcount: number }>();
  for (const e of emps) {
    if (!e.department || !e.team) continue;
    const key = teamKey(e.department, e.team);
    const cur = usedTeams.get(key) ?? { department: e.department, team: e.team, headcount: 0 };
    cur.headcount += 1;
    usedTeams.set(key, cur);
    if (parsed.teams.length && !sheetTeams.has(key)) {
      warnings.push({ row: e.row, message: `${e.department} / ${e.team} is not listed on the Departments sheet.` });
    }
  }
  for (const key of new Set(emps.map((e) => `${e.department}|${e.team}`))) void key;

  // --- reconciliation (computed entitlement vs workbook) -------------------
  const asOf = parsed.asOf ?? fallbackAsOf;
  if (!parsed.asOf && parsed.hasOpening) {
    warnings.push({ message: `The sheet has no "As at <date>" line; using ${asOf} for new-joiner casual leave accrual.` });
  }
  const year = Number(asOf.slice(0, 4));
  let reconciliation: ImportReport["reconciliation"] = null;
  if (parsed.hasOpening) {
    const differences: ReconciliationDiff[] = [];
    let checked = 0;
    for (const e of emps) {
      if (!e.opening || !e.joinDate || !isValidDate(e.joinDate)) continue;
      if (e.employmentType !== "permanent" && e.employmentType !== "contract") continue;
      const emp = { joinDate: e.joinDate, employmentType: e.employmentType as EmploymentType };
      const pairs = [
        ["annual", e.opening.annualEntitlement],
        ["casual", e.opening.casualEntitlement],
        ["medical", e.opening.medicalEntitlement],
      ] as const;
      checked += 1;
      for (const [leaveType, workbook] of pairs) {
        if (workbook === null) continue;
        const computed = entitlement(emp, leaveType, year, asOf);
        if (Math.abs(computed - workbook) > TOLERANCE) {
          differences.push({ empNo: e.empNo, name: e.name, leaveType, computed, workbook });
        }
      }
      const annualBalance = (e.opening.annualEntitlement ?? entitlement(emp, "annual", year, asOf)) + e.opening.annualBf - e.opening.annualTaken;
      const casualBalance = (e.opening.casualEntitlement ?? entitlement(emp, "casual", year, asOf)) - e.opening.casualTaken;
      const medicalBalance = (e.opening.medicalEntitlement ?? entitlement(emp, "medical", year, asOf)) - e.opening.medicalTaken;
      if (annualBalance < 0 || casualBalance < 0 || medicalBalance < 0) {
        warnings.push({ row: e.row, message: `${e.empNo} has a negative balance in the workbook.` });
      }
    }
    reconciliation = { checked, differences };
    if (differences.length) {
      errors.push({
        message: `${differences.length} entitlement difference(s) between the workbook and the leave rules. Fix the workbook or the rules before importing (see the reconciliation list).`,
      });
    }
  }

  // --- report ---------------------------------------------------------------
  const dbTeamKeys = new Set(db.teams.map((t) => teamKey(t.department, t.team)));
  const dbDeptNames = new Set(db.departments.map((d) => d.toLowerCase()));
  const deptNames = new Set([...emps.map((e) => e.department), ...parsed.teams.map((t) => t.department)].filter(Boolean).map((d) => d.toLowerCase()));
  const allTeamKeys = new Set([...usedTeams.keys(), ...sheetTeams.keys()]);

  const treeMap = new Map<string, Map<string, { team: string; manager: string | null; headcount: number }>>();
  const displayDept = new Map<string, string>();
  for (const e of emps) displayDept.set(e.department.toLowerCase(), e.department);
  for (const t of parsed.teams) displayDept.set(t.department.toLowerCase(), displayDept.get(t.department.toLowerCase()) ?? t.department);
  for (const key of allTeamKeys) {
    const [dept] = key.split("|");
    const used = usedTeams.get(key);
    const sheet = sheetTeams.get(key);
    const teamsOfDept = treeMap.get(dept!) ?? new Map();
    teamsOfDept.set(key, {
      team: used?.team ?? sheet!.team,
      manager: sheet?.manager ?? null,
      headcount: used?.headcount ?? 0,
    });
    treeMap.set(dept!, teamsOfDept);
  }
  const tree = [...treeMap.entries()]
    .map(([dept, teams]) => ({
      department: displayDept.get(dept) ?? dept,
      teams: [...teams.values()].sort((a, b) => a.team.localeCompare(b.team)),
    }))
    .sort((a, b) => a.department.localeCompare(b.department));

  const newEmployees = emps.filter((e) => !existingByEmpNo.has(e.empNo.toLowerCase())).length;
  const report: ImportReport = {
    errors,
    warnings,
    asOf: parsed.asOf,
    counts: {
      employees: emps.length,
      newEmployees,
      updatedEmployees: emps.length - newEmployees,
      departments: deptNames.size,
      newDepartments: [...deptNames].filter((d) => !dbDeptNames.has(d)).length,
      teams: allTeamKeys.size,
      newTeams: [...allTeamKeys].filter((k) => !dbTeamKeys.has(k)).length,
    },
    tree,
    reconciliation,
  };

  const plan: ImportPlan | null = errors.length
    ? null
    : { asOf, year, hasOpening: parsed.hasOpening, employees: emps, teams: parsed.teams };
  return { report, plan };
}
