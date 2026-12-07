import { z } from "zod";
import { dateStr, getDb, num, Prisma, toDate, withTx, type PrismaClient } from "@/lib/db";
import { writeAudit } from "@/lib/auth/audit";
import { generateTempPassword, hashPassword } from "@/lib/auth/password";
import { revokeAllSessions } from "@/lib/auth/session-store";
import { isValidDate } from "@/lib/leave-core";

/** HR-only administration. Each function re-checks the role itself. */

export interface HrActor {
  id: number;
  accessRole: string;
  ip?: string | null;
}

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const DENIED = "Not allowed.";
const isHr = (a: HrActor) => a.accessRole === "hr_manager";

// ---------------------------------------------------------------------------
// Employees and accounts
// ---------------------------------------------------------------------------

export interface EmployeeListItem {
  id: number;
  empNo: string;
  name: string;
  email: string | null;
  department: string | null;
  team: string | null;
  designation: string | null;
  accessRole: string;
  active: boolean;
  hasLogin: boolean;
  mustChangePassword: boolean;
  locked: boolean;
}

export async function listEmployees(
  filter: { q?: string; departmentId?: number; page?: number },
  client: PrismaClient = getDb(),
): Promise<{ items: EmployeeListItem[]; total: number; pageSize: number }> {
  const pageSize = 50;
  const q = filter.q?.trim().slice(0, 100);
  const where: Prisma.EmployeeWhereInput = {
    ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { empNo: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    client.employee.count({ where }),
    client.employee.findMany({
      where,
      orderBy: { empNo: "asc" },
      skip: Math.max(0, (filter.page ?? 1) - 1) * pageSize,
      take: pageSize,
      include: {
        department: { select: { name: true } },
        team: { select: { name: true } },
        credentials: { select: { mustChangePassword: true, lockedUntil: true } },
      },
    }),
  ]);
  const now = Date.now();
  return {
    total,
    pageSize,
    items: rows.map((r) => ({
      id: r.id,
      empNo: r.empNo,
      name: r.name,
      email: r.email,
      department: r.department?.name ?? null,
      team: r.team?.name ?? null,
      designation: r.designation,
      accessRole: r.accessRole,
      active: r.active,
      hasLogin: r.credentials !== null,
      mustChangePassword: r.credentials?.mustChangePassword ?? false,
      locked: Boolean(r.credentials?.lockedUntil && r.credentials.lockedUntil.getTime() > now),
    })),
  };
}

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email("Enter a valid email address"));

export async function setEmployeeEmail(
  actor: HrActor,
  employeeId: number,
  rawEmail: string,
  client?: PrismaClient,
): Promise<Outcome> {
  if (!isHr(actor)) return { ok: false, error: DENIED };
  const blank = rawEmail.trim() === "";
  const parsed = blank ? null : emailSchema.safeParse(rawEmail);
  if (parsed && !parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid email" };
  const email = parsed?.success ? parsed.data : null;

  try {
    return await withTx(async (tx) => {
      const target = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
      if (!target) return { ok: false as const, error: "Employee not found." };
      if (email) {
        const clash = await tx.employee.findFirst({
          where: { email: { equals: email, mode: "insensitive" }, NOT: { id: employeeId } },
          select: { empNo: true },
        });
        if (clash) return { ok: false as const, error: `That email already belongs to ${clash.empNo}.` };
      }
      await tx.employee.update({ where: { id: employeeId }, data: { email } });
      await writeAudit(tx, {
        actorId: actor.id,
        action: "employee.email_changed",
        targetType: "employee",
        targetId: employeeId,
        ip: actor.ip,
        detail: { cleared: email === null },
      });
      return { ok: true as const };
    }, client);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2010") {
      return { ok: false, error: "That email is already in use." };
    }
    throw err;
  }
}

/** New temporary password, shown once. Ends every session and clears any lockout. */
export async function resetPassword(
  actor: HrActor,
  employeeId: number,
  client?: PrismaClient,
): Promise<Outcome<{ empNo: string; name: string; tempPassword: string }>> {
  if (!isHr(actor)) return { ok: false, error: DENIED };
  const tempPassword = generateTempPassword();
  const hash = await hashPassword(tempPassword);
  return withTx(async (tx) => {
    const target = await tx.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, empNo: true, name: true, active: true },
    });
    if (!target) return { ok: false as const, error: "Employee not found." };
    if (!target.active) return { ok: false as const, error: "Reactivate this employee first." };
    await tx.credential.upsert({
      where: { employeeId },
      create: { employeeId, passwordHash: hash, mustChangePassword: true },
      update: {
        passwordHash: hash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
        passwordChangedAt: new Date(),
      },
    });
    await revokeAllSessions(tx, employeeId);
    await writeAudit(tx, {
      actorId: actor.id,
      action: "password.reset_by_hr",
      targetType: "employee",
      targetId: employeeId,
      ip: actor.ip,
    });
    return { ok: true as const, empNo: target.empNo, name: target.name, tempPassword };
  }, client);
}

export async function setEmployeeActive(
  actor: HrActor,
  employeeId: number,
  active: boolean,
  client?: PrismaClient,
): Promise<Outcome> {
  if (!isHr(actor)) return { ok: false, error: DENIED };
  if (employeeId === actor.id) return { ok: false, error: "You cannot deactivate your own account." };
  return withTx(async (tx) => {
    const target = await tx.employee.findUnique({ where: { id: employeeId }, select: { accessRole: true } });
    if (!target) return { ok: false as const, error: "Employee not found." };
    if (!active && target.accessRole !== "employee") {
      return { ok: false as const, error: "Hand over the GM or HR manager role (by uploading the updated structure) before deactivating." };
    }
    if (!active) {
      const reports = await tx.employee.count({ where: { reportingManagerId: employeeId, active: true } });
      if (reports > 0) {
        return { ok: false as const, error: `${reports} active employee(s) still report to them. Update the reporting lines first.` };
      }
    }
    await tx.employee.update({ where: { id: employeeId }, data: { active } });
    if (!active) await revokeAllSessions(tx, employeeId);
    await writeAudit(tx, {
      actorId: actor.id,
      action: active ? "employee.activated" : "employee.deactivated",
      targetType: "employee",
      targetId: employeeId,
      ip: actor.ip,
    });
    return { ok: true as const };
  }, client);
}

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

const holidaySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isValidDate, "Use a valid date"),
  name: z.string().trim().min(1, "Give the holiday a name").max(100),
});

export async function addHoliday(actor: HrActor, raw: unknown, client?: PrismaClient): Promise<Outcome> {
  if (!isHr(actor)) return { ok: false, error: DENIED };
  const parsed = holidaySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid holiday" };
  const { date, name } = parsed.data;
  return withTx(async (tx) => {
    await tx.holiday.upsert({ where: { date: toDate(date) }, create: { date: toDate(date), name }, update: { name } });
    await writeAudit(tx, { actorId: actor.id, action: "holiday.saved", targetType: "holiday", targetId: date, ip: actor.ip, detail: { name } });
    return { ok: true as const };
  }, client);
}

export async function deleteHoliday(actor: HrActor, rawDate: string, client?: PrismaClient): Promise<Outcome> {
  if (!isHr(actor)) return { ok: false, error: DENIED };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || !isValidDate(rawDate)) return { ok: false, error: "Invalid date." };
  return withTx(async (tx) => {
    await tx.holiday.deleteMany({ where: { date: toDate(rawDate) } });
    await writeAudit(tx, { actorId: actor.id, action: "holiday.deleted", targetType: "holiday", targetId: rawDate, ip: actor.ip });
    return { ok: true as const };
  }, client);
}

export async function listHolidays(client: PrismaClient = getDb()): Promise<Array<{ date: string; name: string }>> {
  const rows = await client.holiday.findMany({ orderBy: { date: "asc" } });
  return rows.map((r) => ({ date: dateStr(r.date), name: r.name }));
}

// ---------------------------------------------------------------------------
// Structure view and all-employee balances
// ---------------------------------------------------------------------------

export interface StructureView {
  departments: Array<{
    id: number;
    name: string;
    headcount: number;
    teams: Array<{ id: number; name: string; manager: string | null; location: string | null; headcount: number }>;
  }>;
  totalEmployees: number;
}

export async function loadStructure(client: PrismaClient = getDb()): Promise<StructureView> {
  const [depts, teamCounts, deptCounts, total] = await Promise.all([
    client.department.findMany({
      orderBy: { name: "asc" },
      include: { teams: { orderBy: { name: "asc" }, include: { manager: { select: { name: true } } } } },
    }),
    client.employee.groupBy({ by: ["teamId"], where: { active: true }, _count: { _all: true } }),
    client.employee.groupBy({ by: ["departmentId"], where: { active: true }, _count: { _all: true } }),
    client.employee.count({ where: { active: true } }),
  ]);
  const tc = new Map(teamCounts.map((r) => [r.teamId, r._count._all]));
  const dc = new Map(deptCounts.map((r) => [r.departmentId, r._count._all]));
  return {
    totalEmployees: total,
    departments: depts.map((d) => ({
      id: d.id,
      name: d.name,
      headcount: dc.get(d.id) ?? 0,
      teams: d.teams.map((t) => ({
        id: t.id,
        name: t.name,
        manager: t.manager?.name ?? null,
        location: t.location,
        headcount: tc.get(t.id) ?? 0,
      })),
    })),
  };
}

export { num };
