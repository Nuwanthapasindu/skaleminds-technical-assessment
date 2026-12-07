import { Prisma, toDate, type Db } from "@/lib/db";
import { generateTempPassword, hashPassword } from "@/lib/auth/password";
import type { ImportPlan } from "./types";
import { roleFor } from "./validate";

export interface IssuedCredential {
  empNo: string;
  name: string;
  /** Shown to HR once; only the argon2id hash is stored. */
  tempPassword: string;
}

export interface ApplyResult {
  credentials: IssuedCredential[];
  counts: { employees: number; departments: number; teams: number; ledgerRows: number; accounts: number };
}

/** Holidays seeded from the plan docs when a 2026 workbook is imported. */
const SEED_HOLIDAYS_2026 = [{ date: "2026-11-24", name: "Il Poya" }];

/** Hash temporary passwords before the transaction opens (argon2 is slow by design). */
export async function prepareCredentials(
  plan: ImportPlan,
  alreadyHaveLogin: ReadonlySet<string>,
): Promise<Array<IssuedCredential & { hash: string }>> {
  const needing = plan.employees.filter((e) => !alreadyHaveLogin.has(e.empNo));
  const out: Array<IssuedCredential & { hash: string }> = [];
  for (let i = 0; i < needing.length; i += 8) {
    const batch = await Promise.all(
      needing.slice(i, i + 8).map(async (e) => {
        const tempPassword = generateTempPassword();
        return { empNo: e.empNo, name: e.name, tempPassword, hash: await hashPassword(tempPassword) };
      }),
    );
    out.push(...batch);
  }
  return out;
}

/**
 * Apply a validated plan. Upserts only: nothing is truncated, employees missing
 * from the file are left untouched, and system-made ledger rows are never
 * deleted (only previously imported opening rows are replaced).
 * Runs inside the caller's transaction.
 */
export async function applyPlan(
  tx: Prisma.TransactionClient,
  plan: ImportPlan,
  actorId: number,
  credentials: Array<IssuedCredential & { hash: string }>,
): Promise<ApplyResult> {
  const lower = (s: string) => s.toLowerCase();

  // 1. Departments -------------------------------------------------------------
  const deptNames = new Map<string, string>(); // lower -> display
  for (const e of plan.employees) deptNames.set(lower(e.department), deptNames.get(lower(e.department)) ?? e.department);
  for (const t of plan.teams) deptNames.set(lower(t.department), deptNames.get(lower(t.department)) ?? t.department);
  const existingDepts = await tx.department.findMany();
  const deptId = new Map(existingDepts.map((d) => [lower(d.name), d.id]));
  const newDepts = [...deptNames].filter(([k]) => !deptId.has(k)).map(([, name]) => ({ name }));
  if (newDepts.length) await tx.department.createMany({ data: newDepts, skipDuplicates: true });
  for (const d of await tx.department.findMany()) deptId.set(lower(d.name), d.id);

  // 2. Teams ----------------------------------------------------------------------
  const teamKey = (d: string, t: string) => `${lower(d)}|${lower(t)}`;
  const wantedTeams = new Map<string, { department: string; team: string; location: string | null }>();
  for (const e of plan.employees) {
    const k = teamKey(e.department, e.team);
    if (!wantedTeams.has(k)) wantedTeams.set(k, { department: e.department, team: e.team, location: e.location });
  }
  for (const t of plan.teams) {
    wantedTeams.set(teamKey(t.department, t.team), { department: t.department, team: t.team, location: t.location });
  }
  const existingTeams = await tx.team.findMany();
  const teamId = new Map(existingTeams.map((t) => [`${t.departmentId}|${lower(t.name)}`, t.id]));
  const idOfDept = (name: string) => deptId.get(lower(name))!;
  const newTeams = [...wantedTeams.values()]
    .filter((t) => !teamId.has(`${idOfDept(t.department)}|${lower(t.team)}`))
    .map((t) => ({ departmentId: idOfDept(t.department), name: t.team, location: t.location }));
  if (newTeams.length) await tx.team.createMany({ data: newTeams, skipDuplicates: true });
  for (const t of await tx.team.findMany()) teamId.set(`${t.departmentId}|${lower(t.name)}`, t.id);
  const teamIdFor = (d: string, t: string) => teamId.get(`${idOfDept(d)}|${lower(t)}`)!;

  // 3. A new GM replaces the old one (only one GM may exist) ---------------------
  const gmInFile = plan.employees.find((e) => roleFor(e) === "gm");
  if (gmInFile) {
    await tx.employee.updateMany({
      where: { accessRole: "gm", NOT: { empNo: gmInFile.empNo } },
      data: { accessRole: "employee" },
    });
  }

  // 4. Employees: one bulk upsert ---------------------------------------------------
  const rows = plan.employees.map(
    (e) => Prisma.sql`(${e.empNo}, ${e.name}, ${e.email}, ${idOfDept(e.department)}::int,
      ${teamIdFor(e.department, e.team)}::int, ${e.designation}, ${e.location},
      ${e.joinDate}::date, ${e.employmentType}, ${roleFor(e)})`,
  );
  const upserted = await tx.$queryRaw<{ id: number; emp_no: string }[]>(Prisma.sql`
    INSERT INTO employees (emp_no, name, email, department_id, team_id, designation, location,
                           join_date, employment_type, access_role)
    VALUES ${Prisma.join(rows)}
    ON CONFLICT (emp_no) DO UPDATE SET
      name = EXCLUDED.name,
      email = COALESCE(EXCLUDED.email, employees.email),
      department_id = EXCLUDED.department_id,
      team_id = EXCLUDED.team_id,
      designation = EXCLUDED.designation,
      location = EXCLUDED.location,
      join_date = EXCLUDED.join_date,
      employment_type = EXCLUDED.employment_type,
      access_role = CASE WHEN EXCLUDED.access_role <> 'employee' THEN EXCLUDED.access_role
                         ELSE employees.access_role END
    RETURNING id, emp_no`);
  const idByEmpNo = new Map(upserted.map((r) => [r.emp_no, r.id]));

  // 5. Reporting lines: names resolve against the file first, then existing staff ---
  const everyone = await tx.employee.findMany({ select: { id: true, empNo: true, name: true } });
  const byName = new Map<string, string[]>();
  for (const e of everyone) byName.set(lower(e.name), [...(byName.get(lower(e.name)) ?? []), e.empNo]);
  const managerNo = (name: string | null): string | null => {
    if (!name) return null;
    const inFile = plan.employees.filter((e) => lower(e.name) === lower(name));
    if (inFile.length === 1) return inFile[0]!.empNo;
    const any = byName.get(lower(name)) ?? [];
    return any.length === 1 ? any[0]! : null;
  };
  const lines = plan.employees.map(
    (e) => Prisma.sql`(${e.empNo}, ${managerNo(e.reportingManager)})`,
  );
  await tx.$executeRaw(Prisma.sql`
    UPDATE employees e SET reporting_manager_id = m.id
      FROM (VALUES ${Prisma.join(lines)}) AS v(emp_no, mgr_no)
      LEFT JOIN employees m ON m.emp_no = v.mgr_no
     WHERE e.emp_no = v.emp_no
       AND e.reporting_manager_id IS DISTINCT FROM m.id`);

  // 6. Team managers ----------------------------------------------------------------
  for (const t of plan.teams) {
    const no = managerNo(t.manager);
    const manager = no ? everyone.find((e) => e.empNo === no) : undefined;
    await tx.team.update({
      where: { id: teamIdFor(t.department, t.team) },
      data: { managerId: manager?.id ?? null, location: t.location },
    });
  }

  // 7. Opening balances: replace only previously imported rows for this year -----------
  let ledgerRows = 0;
  if (plan.hasOpening) {
    const ids = plan.employees.map((e) => idByEmpNo.get(e.empNo)!).filter(Boolean);
    await tx.ledgerEntry.deleteMany({ where: { employeeId: { in: ids }, source: "workbook_2026", year: plan.year } });
    const note = `Opening balance from workbook as at ${plan.asOf}`;
    const data: Prisma.LedgerEntryCreateManyInput[] = [];
    for (const e of plan.employees) {
      if (!e.opening) continue;
      const employeeId = idByEmpNo.get(e.empNo)!;
      const add = (leaveType: string, kind: string, days: number) => {
        if (days > 0) data.push({ employeeId, year: plan.year, leaveType, kind, days, source: "workbook_2026", note, createdById: actorId });
      };
      add("annual", "carry_forward", e.opening.annualBf);
      add("annual", "taken", e.opening.annualTaken);
      add("casual", "taken", e.opening.casualTaken);
      add("medical", "taken", e.opening.medicalTaken);
      add("no_pay", "taken", e.opening.noPayTaken);
    }
    if (data.length) await tx.ledgerEntry.createMany({ data });
    ledgerRows = data.length;
  }

  // 8. Holidays ------------------------------------------------------------------------
  if (plan.year === 2026) {
    for (const h of SEED_HOLIDAYS_2026) {
      await tx.holiday.upsert({ where: { date: toDate(h.date) }, create: { date: toDate(h.date), name: h.name }, update: {} });
    }
  }

  // 9. Logins for people who have none ------------------------------------------------
  const wanted = credentials.filter((c) => idByEmpNo.has(c.empNo));
  const already = await tx.credential.findMany({
    where: { employeeId: { in: wanted.map((c) => idByEmpNo.get(c.empNo)!) } },
    select: { employeeId: true },
  });
  const haveLogin = new Set(already.map((c) => c.employeeId));
  const issued = wanted.filter((c) => !haveLogin.has(idByEmpNo.get(c.empNo)!));
  if (issued.length) {
    await tx.credential.createMany({
      data: issued.map((c) => ({ employeeId: idByEmpNo.get(c.empNo)!, passwordHash: c.hash, mustChangePassword: true })),
      skipDuplicates: true,
    });
  }

  return {
    credentials: issued.map(({ empNo, name, tempPassword }) => ({ empNo, name, tempPassword })),
    counts: {
      employees: plan.employees.length,
      departments: deptNames.size,
      teams: wantedTeams.size,
      ledgerRows,
      accounts: issued.length,
    },
  };
}

export type { Db };
