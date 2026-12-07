import { dateStr, getDb, num, Prisma, type Db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session-store";
import { dataScope, type DataScope } from "@/lib/auth/policy";
import { addDays, isWorkingDay, type LeaveType } from "@/lib/leave-core";
import { getBalanceSummary, loadHolidays, loadPerson, type BalanceSummary } from "@/lib/queries";
import { loadAllBalances, type EmployeeBalanceRow } from "@/lib/balances-report";

/**
 * Dashboard data. The scope (whose data) is derived from the signed-in user's
 * role and reporting line, never from a client parameter. Only HR and the GM
 * may narrow the organisation view with a department/team filter, and the
 * filter can only ever narrow it.
 */

// A type alias (not an interface) so it is assignable to chart row records.
export type MonthlyPoint = {
  month: number; // 1-12
  label: string;
  annual: number;
  casual: number;
  medical: number;
  no_pay: number;
};

export interface LeaveItem {
  ref: string;
  name: string;
  empNo: string;
  team: string | null;
  leaveType: string;
  fromDate: string;
  toDate: string;
  days: number;
}

export interface Filters {
  departmentId?: number;
  teamId?: number;
}

export interface OwnSection {
  balances: BalanceSummary;
  monthly: MonthlyPoint[];
  statusCounts: Record<string, number>;
  upcoming: LeaveItem[];
  recentDecisions: Array<{ ref: string; status: string; leaveType: string; fromDate: string; toDate: string; comment: string | null; decidedAt: string }>;
  pendingMine: number;
}

export interface TeamSection {
  memberCount: number;
  onLeaveToday: LeaveItem[];
  onLeaveWeek: LeaveItem[];
  /** Month strip: people on approved leave per day. */
  strip: Array<{ date: string; day: number; weekday: number; nonWorking: boolean; count: number; names: string[] }>;
  stripMonthLabel: string;
  byType: Array<{ leaveType: string; label: string; days: number }>;
  pendingItems: Array<{ ref: string; name: string; leaveType: string; fromDate: string; days: number; ageDays: number }>;
  lowBalances: Array<{ name: string; empNo: string; annual: number; casual: number; medical: number }>;
}

export interface OrgSection {
  scopeLabel: string;
  kpis: {
    headcount: number;
    onLeaveToday: number;
    pending: number;
    stuckPending: number;
    shortNoticeShare: number | null;
    noPayDaysYtd: number;
  };
  monthly: MonthlyPoint[];
  statusCounts: Record<string, number>;
  /** By department, or by team when a department is selected. */
  groups: Array<{ name: string; headcount: number; avgAnnual: number; avgCasual: number; avgMedical: number }>;
  groupKind: "department" | "team";
  aging: Array<{ approver: string; count: number; oldestDays: number }>;
  notice: { annualRequests: number; shortNotice: number; overridden: number };
  topUtilisation: Array<{ name: string; empNo: string; department: string | null; takenTotal: number; remaining: number }>;
  lowestBalances: Array<{ name: string; empNo: string; department: string | null; annual: number }>;
  options: { departments: Array<{ id: number; name: string }>; teams: Array<{ id: number; name: string; departmentId: number }> };
  filters: Filters;
}

export interface DashboardData {
  year: number;
  today: string;
  scope: DataScope;
  firstName: string;
  own: OwnSection;
  team: TeamSection | null;
  org: OrgSection | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const emptyMonthly = (): MonthlyPoint[] =>
  MONTHS.map((label, i) => ({ month: i + 1, label, annual: 0, casual: 0, medical: 0, no_pay: 0 }));

const idCond = (ids: number[] | null, col = "r.employee_id") =>
  ids ? Prisma.sql`${Prisma.raw(col)} = ANY(${ids}::int[])` : Prisma.sql`TRUE`;

async function monthlyByType(db: Db, year: number, ids: number[] | null): Promise<MonthlyPoint[]> {
  const rows = await db.$queryRaw<{ month: number; leave_type: string; paid: number; no_pay: number }[]>(Prisma.sql`
    SELECT EXTRACT(MONTH FROM r.from_date)::int AS month, r.leave_type,
           COALESCE(SUM(r.paid_days), 0)::float8 AS paid, COALESCE(SUM(r.no_pay_days), 0)::float8 AS no_pay
      FROM leave_requests r
     WHERE r.status = 'approved' AND EXTRACT(YEAR FROM r.from_date) = ${year} AND ${idCond(ids)}
     GROUP BY 1, 2`);
  const out = emptyMonthly();
  for (const r of rows) {
    const m = out[r.month - 1]!;
    m[r.leave_type as "annual" | "casual" | "medical"] += r.paid;
    m.no_pay += r.no_pay;
  }
  return out.map((m) => ({ ...m, annual: round(m.annual), casual: round(m.casual), medical: round(m.medical), no_pay: round(m.no_pay) }));
}

const round = (n: number) => Math.round(n * 10) / 10;

async function statusCounts(db: Db, year: number, ids: number[] | null): Promise<Record<string, number>> {
  const rows = await db.$queryRaw<{ status: string; n: number }[]>(Prisma.sql`
    SELECT r.status, count(*)::int AS n FROM leave_requests r
     WHERE EXTRACT(YEAR FROM r.from_date) = ${year} AND ${idCond(ids)} GROUP BY 1`);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

async function subtreeIds(db: Db, userId: number): Promise<number[]> {
  const rows = await db.$queryRaw<{ id: number }[]>(Prisma.sql`
    WITH RECURSIVE sub(id) AS (
      SELECT id FROM employees WHERE reporting_manager_id = ${userId} AND active
      UNION
      SELECT e.id FROM employees e JOIN sub s ON e.reporting_manager_id = s.id WHERE e.active
    ) SELECT id FROM sub`);
  return rows.map((r) => r.id);
}

interface LeaveRow {
  ref: string;
  name: string;
  emp_no: string;
  team: string | null;
  leave_type: string;
  from_date: string;
  to_date: string;
  days: number;
}

async function approvedOverlapping(db: Db, from: string, to: string, ids: number[] | null): Promise<LeaveItem[]> {
  const rows = await db.$queryRaw<LeaveRow[]>(Prisma.sql`
    SELECT r.ref, e.name, e.emp_no, t.name AS team, r.leave_type,
           to_char(r.from_date, 'YYYY-MM-DD') AS from_date, to_char(r.to_date, 'YYYY-MM-DD') AS to_date,
           r.requested_days::float8 AS days
      FROM leave_requests r
      JOIN employees e ON e.id = r.employee_id
      LEFT JOIN teams t ON t.id = e.team_id
     WHERE r.status = 'approved' AND r.from_date <= ${from === to ? to : to}::date AND r.to_date >= ${from}::date
       AND ${idCond(ids)}
     ORDER BY r.from_date, e.name`);
  return rows.map((r) => ({
    ref: r.ref, name: r.name, empNo: r.emp_no, team: r.team, leaveType: r.leave_type,
    fromDate: r.from_date, toDate: r.to_date, days: r.days,
  }));
}

export async function loadDashboard(
  user: Pick<SessionUser, "id" | "name" | "accessRole" | "isManager">,
  filters: Filters,
  today: string,
  db: Db = getDb(),
): Promise<DashboardData> {
  const year = Number(today.slice(0, 4));
  const scope = dataScope(user);
  const me = await loadPerson(user.id, db);
  if (!me) throw new Error("Signed-in employee not found");

  // ---- Own section (everyone) ------------------------------------------------
  const own = await loadOwn(db, user.id, me, year, today);

  // ---- Team section (managers) -------------------------------------------------
  let team: TeamSection | null = null;
  if (scope === "team") {
    team = await loadTeam(db, user.id, year, today);
  }

  // ---- Organisation section (HR, GM) ---------------------------------------------
  let org: OrgSection | null = null;
  if (scope === "org") {
    org = await loadOrg(db, year, today, filters);
  }

  return { year, today, scope, firstName: user.name.split(" ")[0] ?? user.name, own, team, org };
}

async function loadOwn(db: Db, userId: number, me: NonNullable<Awaited<ReturnType<typeof loadPerson>>>, year: number, today: string): Promise<OwnSection> {
  const ids = [userId];
  const [balances, monthly, counts, upcoming, decided, pending] = await Promise.all([
    getBalanceSummary(me, year, today, db),
    monthlyByType(db, year, ids),
    statusCounts(db, year, ids),
    approvedOverlapping(db, today, addDays(today, 180), ids),
    db.leaveRequest.findMany({
      where: { employeeId: userId, status: { in: ["approved", "rejected"] } },
      orderBy: { decidedAt: "desc" },
      take: 5,
      include: { steps: { orderBy: { stepNo: "desc" }, select: { comment: true, decision: true, decidedAt: true } } },
    }),
    db.leaveRequest.count({ where: { employeeId: userId, status: "pending" } }),
  ]);
  return {
    balances,
    monthly,
    statusCounts: counts,
    upcoming: upcoming.slice(0, 5),
    recentDecisions: decided.map((r) => ({
      ref: r.ref,
      status: r.status,
      leaveType: r.leaveType,
      fromDate: dateStr(r.fromDate),
      toDate: dateStr(r.toDate),
      comment: r.steps.find((s) => s.comment)?.comment ?? null,
      decidedAt: (r.decidedAt ?? r.submittedAt).toISOString(),
    })),
    pendingMine: pending,
  };
}

async function loadTeam(db: Db, userId: number, year: number, today: string): Promise<TeamSection> {
  const ids = await subtreeIds(db, userId);
  const monthStart = `${today.slice(0, 8)}01`;
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const holidays = await loadHolidays(db);

  const [monthLeave, byTypeRows, pendingRows, balances] = await Promise.all([
    approvedOverlapping(db, monthStart, monthEnd, ids),
    db.$queryRaw<{ leave_type: string; days: number }[]>(Prisma.sql`
      SELECT r.leave_type, COALESCE(SUM(r.paid_days), 0)::float8 AS days
        FROM leave_requests r
       WHERE r.status = 'approved' AND EXTRACT(YEAR FROM r.from_date) = ${year} AND ${idCond(ids)}
       GROUP BY 1`),
    db.$queryRaw<{ ref: string; name: string; leave_type: string; from_date: string; days: number; age: number }[]>(Prisma.sql`
      SELECT r.ref, e.name, r.leave_type, to_char(r.from_date, 'YYYY-MM-DD') AS from_date,
             r.requested_days::float8 AS days,
             GREATEST(0, (${today}::date - r.submitted_at::date))::int AS age
        FROM leave_requests r JOIN employees e ON e.id = r.employee_id
       WHERE r.status = 'pending' AND ${idCond(ids)}
       ORDER BY r.submitted_at ASC LIMIT 8`),
    loadAllBalances(year, today, { ids }, db),
  ]);

  const strip = [];
  const lastDay = Number(monthEnd.slice(8, 10));
  for (let d = 1; d <= lastDay; d++) {
    const date = `${monthStart.slice(0, 8)}${String(d).padStart(2, "0")}`;
    const on = monthLeave.filter((l) => l.fromDate <= date && l.toDate >= date);
    strip.push({
      date,
      day: d,
      weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
      nonWorking: !isWorkingDay(date, holidays),
      count: on.length,
      names: on.map((l) => l.name),
    });
  }

  const weekEnd = addDays(today, 6);
  const labelOf = (t: string) => ({ annual: "Annual", casual: "Casual", medical: "Medical", no_pay: "No-pay" })[t] ?? t;
  const byType = (["annual", "casual", "medical"] as const).map((t) => ({
    leaveType: t,
    label: labelOf(t),
    days: round(byTypeRows.find((r) => r.leave_type === t)?.days ?? 0),
  }));

  return {
    memberCount: ids.length,
    onLeaveToday: monthLeave.filter((l) => l.fromDate <= today && l.toDate >= today),
    onLeaveWeek: (await approvedOverlapping(db, today, weekEnd, ids)).filter((l) => !(l.fromDate <= today && l.toDate >= today)),
    strip,
    stripMonthLabel: `${MONTH_NAMES[m - 1]} ${y}`,
    byType,
    pendingItems: pendingRows.map((r) => ({ ref: r.ref, name: r.name, leaveType: r.leave_type, fromDate: r.from_date, days: r.days, ageDays: r.age })),
    lowBalances: balances
      .filter((b) => b.annual <= 2)
      .sort((a, b) => a.annual - b.annual)
      .slice(0, 6)
      .map((b) => ({ name: b.name, empNo: b.empNo, annual: b.annual, casual: b.casual, medical: b.medical })),
  };
}

async function loadOrg(db: Db, year: number, today: string, filters: Filters): Promise<OrgSection> {
  const [departments, teams] = await Promise.all([
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.team.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, departmentId: true } }),
  ]);

  // The filter only narrows: unknown ids are dropped, a team must belong to the department.
  const validDept = departments.find((d) => d.id === filters.departmentId);
  const validTeam = teams.find((t) => t.id === filters.teamId && (!validDept || t.departmentId === validDept.id));
  const effective: Filters = { departmentId: validTeam ? validTeam.departmentId : validDept?.id, teamId: validTeam?.id };
  const narrowed = Boolean(effective.departmentId || effective.teamId);

  let ids: number[] | null = null;
  if (narrowed) {
    const rows = await db.employee.findMany({
      where: { active: true, ...(effective.teamId ? { teamId: effective.teamId } : { departmentId: effective.departmentId }) },
      select: { id: true },
    });
    ids = rows.map((r) => r.id);
  }

  const [monthly, counts, balances, onLeave, pendingRows, stuckRows, noticeRows, noPayRows, headcount, agingRows] = await Promise.all([
    monthlyByType(db, year, ids),
    statusCounts(db, year, ids),
    loadAllBalances(year, today, { ...(ids ? { ids } : {}) }, db),
    approvedOverlapping(db, today, today, ids),
    db.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM leave_requests r WHERE r.status = 'pending' AND ${idCond(ids)}`),
    db.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM leave_requests r
       WHERE r.status = 'pending' AND r.from_date < ${today}::date AND ${idCond(ids)}`),
    db.$queryRaw<{ total: number; short: number; overridden: number }[]>(Prisma.sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE r.short_notice)::int AS short,
             count(*) FILTER (WHERE r.override_by IS NOT NULL)::int AS overridden
        FROM leave_requests r
       WHERE r.leave_type = 'annual' AND r.status <> 'cancelled'
         AND EXTRACT(YEAR FROM r.from_date) = ${year} AND ${idCond(ids)}`),
    db.$queryRaw<{ days: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM(l.days), 0)::float8 AS days FROM ledger l
       WHERE l.leave_type = 'no_pay' AND l.kind = 'taken' AND l.year = ${year} AND ${idCond(ids, "l.employee_id")}`),
    db.employee.count({ where: { active: true, ...(ids ? { id: { in: ids } } : {}) } }),
    db.$queryRaw<{ approver: string; n: number; oldest: number }[]>(Prisma.sql`
      SELECT a.name AS approver, count(*)::int AS n,
             MAX(GREATEST(0, (${today}::date - r.submitted_at::date)))::int AS oldest
        FROM leave_requests r
        JOIN approval_steps s ON s.request_id = r.id AND s.step_no = r.current_step AND s.decision = 'pending'
        JOIN employees a ON a.id = s.approver_id
       WHERE r.status = 'pending' AND ${idCond(ids)}
       GROUP BY a.name ORDER BY n DESC, oldest DESC LIMIT 10`),
  ]);

  // Average remaining balance by department, or by team once a department is chosen.
  const groupKind: OrgSection["groupKind"] = effective.departmentId ? "team" : "department";
  const bucket = new Map<string, EmployeeBalanceRow[]>();
  for (const b of balances) {
    const key = (groupKind === "team" ? b.team : b.department) ?? "Unassigned";
    bucket.set(key, [...(bucket.get(key) ?? []), b]);
  }
  const avg = (rows: EmployeeBalanceRow[], k: "annual" | "casual" | "medical") =>
    rows.length ? round(rows.reduce((a, r) => a + r[k], 0) / rows.length) : 0;
  const groups = [...bucket.entries()]
    .map(([name, rows]) => ({
      name,
      headcount: rows.length,
      avgAnnual: avg(rows, "annual"),
      avgCasual: avg(rows, "casual"),
      avgMedical: avg(rows, "medical"),
    }))
    .sort((a, b) => b.headcount - a.headcount);

  const notice = noticeRows[0] ?? { total: 0, short: 0, overridden: 0 };
  const scopeLabel = validTeam ? `${validTeam.name} team` : validDept ? `${validDept.name} department` : "Whole company";

  return {
    scopeLabel,
    kpis: {
      headcount,
      onLeaveToday: new Set(onLeave.map((l) => l.empNo)).size,
      pending: pendingRows[0]?.n ?? 0,
      stuckPending: stuckRows[0]?.n ?? 0,
      shortNoticeShare: notice.total ? Math.round((notice.short / notice.total) * 100) : null,
      noPayDaysYtd: round(noPayRows[0]?.days ?? 0),
    },
    monthly,
    statusCounts: counts,
    groups,
    groupKind,
    aging: agingRows.map((r) => ({ approver: r.approver, count: r.n, oldestDays: r.oldest })),
    notice: { annualRequests: notice.total, shortNotice: notice.short, overridden: notice.overridden },
    topUtilisation: [...balances]
      .sort((a, b) => b.takenTotal - a.takenTotal)
      .slice(0, 8)
      .map((b) => ({ name: b.name, empNo: b.empNo, department: b.department, takenTotal: round(b.takenTotal), remaining: round(b.annual + b.casual + b.medical) })),
    lowestBalances: [...balances]
      .sort((a, b) => a.annual - b.annual)
      .slice(0, 8)
      .map((b) => ({ name: b.name, empNo: b.empNo, department: b.department, annual: b.annual })),
    options: { departments, teams },
    filters: effective,
  };
}

export type { LeaveType };
export { num };
