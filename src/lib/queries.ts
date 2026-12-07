import { dateStr, getDb, num, Prisma, type Db } from "@/lib/db";
import {
  balance as coreBalance,
  entitlement,
  settingsFromRecord,
  splitPaidAndNoPay,
  type AccessRole,
  type EmploymentType,
  type LeaveType,
  type LedgerEntry,
  type Person,
  type RequestStatus,
  type Settings,
} from "@/lib/leave-core";
import { employeeScope } from "@/lib/scope";
import { dataScope, type DataScope } from "@/lib/auth/policy";

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------

const personSelect = {
  id: true,
  empNo: true,
  name: true,
  joinDate: true,
  employmentType: true,
  reportingManagerId: true,
  accessRole: true,
  active: true,
} as const;

type PersonRow = Prisma.EmployeeGetPayload<{ select: typeof personSelect }>;

export const toPerson = (r: PersonRow): Person => ({
  id: r.id,
  empNo: r.empNo,
  name: r.name,
  joinDate: dateStr(r.joinDate),
  employmentType: r.employmentType as EmploymentType,
  reportingManagerId: r.reportingManagerId,
  accessRole: r.accessRole as AccessRole,
  active: r.active,
});

export async function loadPeople(db: Db = getDb()): Promise<Person[]> {
  return (await db.employee.findMany({ select: personSelect })).map(toPerson);
}

export async function loadPerson(id: number, db: Db = getDb()): Promise<Person | null> {
  const row = await db.employee.findUnique({ where: { id }, select: personSelect });
  return row ? toPerson(row) : null;
}

export async function loadHolidays(db: Db = getDb()): Promise<Set<string>> {
  const rows = await db.holiday.findMany({ select: { date: true } });
  return new Set(rows.map((r) => dateStr(r.date)));
}

export async function loadSettings(db: Db = getDb()): Promise<Settings> {
  const rows = await db.setting.findMany();
  return settingsFromRecord(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

export async function loadLedger(employeeId: number, year: number, db: Db = getDb()): Promise<LedgerEntry[]> {
  const rows = await db.ledgerEntry.findMany({
    where: { employeeId, year },
    select: { year: true, leaveType: true, kind: true, days: true },
  });
  return rows.map((r) => ({
    year: r.year,
    leaveType: r.leaveType as LeaveType,
    kind: r.kind as LedgerEntry["kind"],
    days: num(r.days),
  }));
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export interface BalanceLine {
  leaveType: "annual" | "casual" | "medical";
  entitlement: number;
  carryForward: number;
  adjustments: number;
  taken: number;
  remaining: number;
  pending: number;
}

export interface BalanceSummary {
  year: number;
  lines: BalanceLine[];
  noPayTaken: number;
}

const PAID_TYPES = ["annual", "casual", "medical"] as const;

export function summariseBalances(
  employee: Pick<Person, "joinDate" | "employmentType">,
  year: number,
  asOf: string,
  ledger: readonly LedgerEntry[],
  pendingByType: Partial<Record<LeaveType, number>> = {},
): BalanceSummary {
  const sum = (type: LeaveType, kind: LedgerEntry["kind"]) =>
    ledger
      .filter((e) => e.year === year && e.leaveType === type && e.kind === kind)
      .reduce((acc, e) => acc + e.days, 0);

  const lines: BalanceLine[] = PAID_TYPES.map((leaveType) => ({
    leaveType,
    entitlement: entitlement(employee, leaveType, year, asOf),
    carryForward: leaveType === "annual" ? sum("annual", "carry_forward") : 0,
    adjustments: sum(leaveType, "adjustment"),
    taken: sum(leaveType, "taken"),
    remaining: coreBalance(employee, leaveType, year, asOf, ledger),
    pending: pendingByType[leaveType] ?? 0,
  }));
  return { year, lines, noPayTaken: sum("no_pay", "taken") };
}

export async function pendingDaysByType(
  employeeId: number,
  year: number,
  db: Db = getDb(),
): Promise<Partial<Record<LeaveType, number>>> {
  const rows = await db.leaveRequest.groupBy({
    by: ["leaveType"],
    where: {
      employeeId,
      status: "pending",
      fromDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
    },
    _sum: { requestedDays: true },
  });
  return Object.fromEntries(rows.map((r) => [r.leaveType, num(r._sum.requestedDays) ?? 0]));
}

export async function getBalanceSummary(
  employee: Person,
  year: number,
  asOf: string,
  db: Db = getDb(),
): Promise<BalanceSummary> {
  const [ledger, pending] = await Promise.all([
    loadLedger(employee.id, year, db),
    pendingDaysByType(employee.id, year, db),
  ]);
  return summariseBalances(employee, year, asOf, ledger, pending);
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface RequestRow {
  id: number;
  ref: string;
  employeeId: number;
  employeeName: string;
  empNo: string;
  department: string | null;
  team: string | null;
  leaveType: "annual" | "casual" | "medical";
  fromDate: string;
  toDate: string;
  halfDay: boolean;
  requestedDays: number;
  reason: string | null;
  status: RequestStatus;
  currentStep: number;
  shortNotice: boolean;
  proofRequired: boolean;
  proofReceived: boolean;
  paidDays: number | null;
  noPayDays: number | null;
  submittedAt: string;
  decidedAt: string | null;
  currentApproverId: number | null;
  currentApproverName: string | null;
}

const requestInclude = {
  employee: { select: { name: true, empNo: true, department: { select: { name: true } }, team: { select: { name: true } } } },
  steps: { include: { approver: { select: { id: true, name: true } } }, orderBy: { stepNo: "asc" } },
} satisfies Prisma.LeaveRequestInclude;

type RequestWithRels = Prisma.LeaveRequestGetPayload<{ include: typeof requestInclude }>;

const mapRequest = (r: RequestWithRels): RequestRow => {
  const current = r.status === "pending" ? r.steps.find((s) => s.stepNo === r.currentStep) : undefined;
  return {
    id: r.id,
    ref: r.ref,
    employeeId: r.employeeId,
    employeeName: r.employee.name,
    empNo: r.employee.empNo,
    department: r.employee.department?.name ?? null,
    team: r.employee.team?.name ?? null,
    leaveType: r.leaveType as RequestRow["leaveType"],
    fromDate: dateStr(r.fromDate),
    toDate: dateStr(r.toDate),
    halfDay: r.halfDay,
    requestedDays: num(r.requestedDays),
    reason: r.reason,
    status: r.status as RequestStatus,
    currentStep: r.currentStep,
    shortNotice: r.shortNotice,
    proofRequired: r.proofRequired,
    proofReceived: r.proofReceived,
    paidDays: num(r.paidDays),
    noPayDays: num(r.noPayDays),
    submittedAt: r.submittedAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    currentApproverId: current?.approver.id ?? null,
    currentApproverName: current?.approver.name ?? null,
  };
};

export async function listMyRequests(employeeId: number, db: Db = getDb()): Promise<RequestRow[]> {
  const rows = await db.leaveRequest.findMany({
    where: { employeeId },
    include: requestInclude,
    orderBy: { submittedAt: "desc" },
    take: 200,
  });
  return rows.map(mapRequest);
}

/**
 * One request, only if the user may see it: their own, one they are an approver
 * on, or (scope permitting) one from their team or organisation.
 */
export async function getRequestForUser(
  id: number,
  userId: number,
  scope: DataScope,
  db: Db = getDb(),
): Promise<RequestRow | null> {
  const visible = await db.$queryRaw<{ id: number }[]>(Prisma.sql`
    SELECT r.id FROM leave_requests r JOIN employees e ON e.id = r.employee_id
     WHERE r.id = ${id}
       AND (${employeeScope(scope, "e", userId)}
            OR EXISTS (SELECT 1 FROM approval_steps x WHERE x.request_id = r.id AND x.approver_id = ${userId}))`);
  if (!visible.length) return null;
  const row = await db.leaveRequest.findUnique({ where: { id }, include: requestInclude });
  return row ? mapRequest(row) : null;
}

export interface ApprovalItem extends RequestRow {
  stepNo: number;
  assignedApproverId: number;
  assignedApproverName: string;
  onBehalf: boolean;
  /** Preview of the paid / no-pay split at today's balance. */
  previewPaid: number;
  previewNoPay: number;
  /** Whether the viewer may tick the notice override on this request. */
  canOverride: boolean;
  steps: Array<{ stepNo: number; approverName: string; decision: string }>;
}

/**
 * Pending steps waiting for this user's decision. HR also sees every other
 * pending step (marked "on behalf"), except their own request.
 */
export async function listApprovalsFor(
  user: { id: number; accessRole: AccessRole },
  db: Db = getDb(),
): Promise<ApprovalItem[]> {
  const isHrUser = user.accessRole === "hr_manager";
  const requests = await db.leaveRequest.findMany({
    where: {
      status: "pending",
      employeeId: { not: user.id },
      steps: isHrUser
        ? { some: { decision: "pending" } }
        : { some: { decision: "pending", approverId: user.id } },
    },
    include: {
      ...requestInclude,
      employee: {
        select: {
          name: true,
          empNo: true,
          joinDate: true,
          employmentType: true,
          department: { select: { name: true } },
          team: { select: { name: true } },
        },
      },
    },
    orderBy: { submittedAt: "asc" },
  });

  const items: ApprovalItem[] = [];
  const cache = new Map<string, number>();
  for (const r of requests) {
    const step = r.steps.find((s) => s.stepNo === r.currentStep && s.decision === "pending");
    if (!step) continue;
    if (!isHrUser && step.approverId !== user.id) continue;

    const year = r.fromDate.getUTCFullYear();
    const key = `${r.employeeId}:${r.leaveType}:${year}`;
    let available = cache.get(key);
    if (available === undefined) {
      const ledger = await loadLedger(r.employeeId, year, db);
      available = coreBalance(
        { joinDate: dateStr(r.employee.joinDate), employmentType: r.employee.employmentType as EmploymentType },
        r.leaveType as LeaveType,
        year,
        dateStr(r.fromDate),
        ledger,
      );
      cache.set(key, available);
    }
    const split = splitPaidAndNoPay(num(r.requestedDays), available);
    items.push({
      ...mapRequest(r),
      stepNo: step.stepNo,
      assignedApproverId: step.approver.id,
      assignedApproverName: step.approver.name,
      onBehalf: step.approverId !== user.id,
      previewPaid: split.paidDays,
      previewNoPay: split.noPayDays,
      canOverride: user.accessRole === "hr_manager" || user.accessRole === "gm",
      steps: r.steps.map((s) => ({ stepNo: s.stepNo, approverName: s.approver.name, decision: s.decision })),
    });
  }
  return items;
}

/** Number of requests waiting on this user right now (for the nav badge). */
export async function countPendingFor(
  user: { id: number; accessRole: AccessRole },
  db: Db = getDb(),
): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT count(*)::int AS n
      FROM leave_requests r
      JOIN approval_steps s ON s.request_id = r.id AND s.step_no = r.current_step
     WHERE r.status = 'pending' AND s.decision = 'pending' AND r.employee_id <> ${user.id}
       AND (s.approver_id = ${user.id} OR ${user.accessRole === "hr_manager"}::boolean)`);
  return rows[0]?.n ?? 0;
}

// ---------------------------------------------------------------------------
// History (managers, HR manager, GM)
// ---------------------------------------------------------------------------

export const HISTORY_PAGE_SIZE = 50;
export const HISTORY_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

export interface HistoryStep {
  stepNo: number;
  approverName: string;
  decision: string;
  actedByName: string | null;
  onBehalf: boolean;
  override: boolean;
  comment: string | null;
  decidedAt: string | null;
}

export interface HistoryRow extends RequestRow {
  steps: HistoryStep[];
}

export interface RequestHistory {
  rows: HistoryRow[];
  /** Totals by status across everything the viewer may see, not just this page. */
  counts: Record<(typeof HISTORY_STATUSES)[number], number>;
  page: number;
  pages: number;
}

const historyInclude = {
  employee: requestInclude.employee,
  steps: {
    include: { approver: { select: { id: true, name: true } }, actedBy: { select: { name: true } } },
    orderBy: { stepNo: "asc" },
  },
} satisfies Prisma.LeaveRequestInclude;

/**
 * Every request the viewer oversees, in any status, newest first. HR and the GM
 * see the organisation. A manager sees their reporting line plus anything they
 * were an approver on, never their own (that is "My requests"). Employees get
 * nothing.
 */
export async function listRequestHistory(
  user: { id: number; accessRole: AccessRole; isManager: boolean },
  filter: { status?: (typeof HISTORY_STATUSES)[number]; page?: number } = {},
  db: Db = getDb(),
): Promise<RequestHistory> {
  const counts = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  const scope = dataScope(user);
  if (scope === "self") return { rows: [], counts, page: 1, pages: 1 };

  const visible =
    scope === "org"
      ? Prisma.sql`TRUE`
      : Prisma.sql`r.employee_id <> ${user.id}
          AND (${employeeScope(scope, "e", user.id)}
               OR EXISTS (SELECT 1 FROM approval_steps x WHERE x.request_id = r.id AND x.approver_id = ${user.id}))`;
  const source = Prisma.sql`FROM leave_requests r JOIN employees e ON e.id = r.employee_id WHERE ${visible}`;

  const grouped = await db.$queryRaw<{ status: keyof typeof counts; n: number }[]>(
    Prisma.sql`SELECT r.status, count(*)::int AS n ${source} GROUP BY r.status`,
  );
  for (const g of grouped) counts[g.status] = g.n;

  const total = filter.status ? counts[filter.status] : Object.values(counts).reduce((a, n) => a + n, 0);
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filter.page ?? 1) || 1), pages);

  const ids = await db.$queryRaw<{ id: number }[]>(Prisma.sql`
    SELECT r.id ${source} ${filter.status ? Prisma.sql`AND r.status = ${filter.status}` : Prisma.empty}
     ORDER BY r.submitted_at DESC, r.id DESC
     LIMIT ${HISTORY_PAGE_SIZE} OFFSET ${(page - 1) * HISTORY_PAGE_SIZE}`);
  const found = await db.leaveRequest.findMany({
    where: { id: { in: ids.map((r) => r.id) } },
    include: historyInclude,
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
  });

  const rows = found.map((r) => ({
    ...mapRequest(r),
    steps: r.steps.map((s) => ({
      stepNo: s.stepNo,
      approverName: s.approver.name,
      decision: s.decision,
      actedByName: s.actedBy?.name ?? null,
      onBehalf: s.onBehalf,
      override: s.override,
      comment: s.comment,
      decidedAt: s.decidedAt ? s.decidedAt.toISOString() : null,
    })),
  }));
  return { rows, counts, page, pages };
}

export interface OverlapRow {
  ref: string;
  fromDate: string;
  toDate: string;
}

export async function findOverlap(
  employeeId: number,
  from: string,
  to: string,
  db: Db = getDb(),
): Promise<OverlapRow | null> {
  const row = await db.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ["pending", "approved"] },
      fromDate: { lte: new Date(`${to}T00:00:00.000Z`) },
      toDate: { gte: new Date(`${from}T00:00:00.000Z`) },
    },
    select: { ref: true, fromDate: true, toDate: true },
  });
  return row ? { ref: row.ref, fromDate: dateStr(row.fromDate), toDate: dateStr(row.toDate) } : null;
}
