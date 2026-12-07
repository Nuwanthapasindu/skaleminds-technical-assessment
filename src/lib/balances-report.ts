import { getDb, num, type Db } from "@/lib/db";
import { balance, type EmploymentType, type LeaveType, type LedgerEntry } from "@/lib/leave-core";
import { dateStr } from "@/lib/db";

export interface EmployeeBalanceRow {
  id: number;
  empNo: string;
  name: string;
  department: string | null;
  departmentId: number | null;
  team: string | null;
  teamId: number | null;
  annual: number;
  casual: number;
  medical: number;
  noPayTaken: number;
  takenTotal: number;
}

/**
 * Balances for every active employee (org-wide view, HR and GM only; callers
 * must check the role). Computed with the same core functions as everywhere else.
 */
export async function loadAllBalances(
  year: number,
  asOf: string,
  filter: { departmentId?: number; teamId?: number; ids?: number[] } = {},
  db: Db = getDb(),
): Promise<EmployeeBalanceRow[]> {
  const employees = await db.employee.findMany({
    where: {
      active: true,
      ...(filter.ids ? { id: { in: filter.ids } } : {}),
      ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      ...(filter.teamId ? { teamId: filter.teamId } : {}),
    },
    orderBy: { empNo: "asc" },
    include: { department: { select: { name: true } }, team: { select: { name: true } } },
  });
  const ledgerRows = await db.ledgerEntry.findMany({
    where: { year, employeeId: { in: employees.map((e) => e.id) } },
    select: { employeeId: true, year: true, leaveType: true, kind: true, days: true },
  });
  const byEmployee = new Map<number, LedgerEntry[]>();
  for (const r of ledgerRows) {
    const list = byEmployee.get(r.employeeId) ?? [];
    list.push({ year: r.year, leaveType: r.leaveType as LeaveType, kind: r.kind as LedgerEntry["kind"], days: num(r.days) });
    byEmployee.set(r.employeeId, list);
  }

  return employees.map((e) => {
    const person = { joinDate: dateStr(e.joinDate), employmentType: e.employmentType as EmploymentType };
    const ledger = byEmployee.get(e.id) ?? [];
    const taken = (type: LeaveType) =>
      ledger.filter((l) => l.leaveType === type && l.kind === "taken").reduce((a, l) => a + l.days, 0);
    return {
      id: e.id,
      empNo: e.empNo,
      name: e.name,
      department: e.department?.name ?? null,
      departmentId: e.departmentId,
      team: e.team?.name ?? null,
      teamId: e.teamId,
      annual: balance(person, "annual", year, asOf, ledger),
      casual: balance(person, "casual", year, asOf, ledger),
      medical: balance(person, "medical", year, asOf, ledger),
      noPayTaken: taken("no_pay"),
      takenTotal: taken("annual") + taken("casual") + taken("medical"),
    };
  });
}
