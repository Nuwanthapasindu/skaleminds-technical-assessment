import { createHash, randomBytes } from "node:crypto";
import { Prisma, type Db } from "@/lib/db";
import type { AccessRole } from "@/lib/leave-core";

export const SESSION_IDLE_MINUTES = 30;
export const SESSION_ABSOLUTE_HOURS = 8;

export interface SessionUser {
  id: number;
  empNo: string;
  name: string;
  email: string | null;
  accessRole: AccessRole;
  isManager: boolean;
  mustChangePassword: boolean;
  /** Hash of the presented token; lets the user keep this session on password change. */
  sessionHash: string;
}

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url"); // 256 bits
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface SessionMeta {
  ip?: string | null;
  userAgent?: string | null;
}

const MIN = 60_000;
const HOUR = 60 * MIN;

export async function createSession(
  db: Db,
  employeeId: number,
  meta: SessionMeta = {},
  now: Date = new Date(),
): Promise<{ token: string; maxAgeSeconds: number }> {
  const token = newSessionToken();
  await db.session.create({
    data: {
      idHash: hashToken(token),
      employeeId,
      idleExpiresAt: new Date(now.getTime() + SESSION_IDLE_MINUTES * MIN),
      absExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_HOURS * HOUR),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    },
  });
  return { token, maxAgeSeconds: SESSION_ABSOLUTE_HOURS * 3600 };
}

interface SessionRow {
  id: number;
  emp_no: string;
  name: string;
  email: string | null;
  access_role: string;
  must_change_password: boolean;
  is_manager: boolean;
}

/**
 * Resolve a presented token to a user, or null. Checks revocation, idle and
 * absolute expiry, and that the employee is still active. Slides the idle
 * window (at most once a minute). All time comparisons use the database clock
 * (this runs while rendering pages, where reading the JS clock is not allowed).
 */
export async function validateSession(db: Db, token: string): Promise<SessionUser | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const sessionHash = hashToken(token);

  const rows = await db.$queryRaw<SessionRow[]>(Prisma.sql`
    SELECT e.id, e.emp_no, e.name, e.email, e.access_role, c.must_change_password,
           EXISTS (SELECT 1 FROM employees r WHERE r.reporting_manager_id = e.id AND r.active) AS is_manager
      FROM sessions s
      JOIN employees e ON e.id = s.employee_id AND e.active
      JOIN credentials c ON c.employee_id = e.id
     WHERE s.id_hash = ${sessionHash}
       AND s.revoked_at IS NULL
       AND s.idle_expires_at > now()
       AND s.abs_expires_at > now()`);
  const row = rows[0];
  if (!row) return null;

  await db.$executeRaw(Prisma.sql`
    UPDATE sessions
       SET last_seen_at = now(),
           idle_expires_at = LEAST(now() + make_interval(mins => ${SESSION_IDLE_MINUTES}::int), abs_expires_at)
     WHERE id_hash = ${sessionHash} AND last_seen_at < now() - interval '60 seconds'`);

  return {
    id: row.id,
    empNo: row.emp_no,
    name: row.name,
    email: row.email,
    accessRole: row.access_role as AccessRole,
    isManager: row.is_manager,
    mustChangePassword: row.must_change_password,
    sessionHash,
  };
}

export async function revokeSession(db: Db, token: string): Promise<void> {
  await db.session.updateMany({
    where: { idHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Revoke every live session of an employee, optionally keeping one. */
export async function revokeAllSessions(db: Db, employeeId: number, exceptHash?: string): Promise<void> {
  await db.session.updateMany({
    where: { employeeId, revokedAt: null, ...(exceptHash ? { NOT: { idHash: exceptHash } } : {}) },
    data: { revokedAt: new Date() },
  });
}

/** Housekeeping, run opportunistically on login. */
export async function purgeStale(db: Db): Promise<void> {
  const week = new Date(Date.now() - 7 * 24 * HOUR);
  await db.session.deleteMany({
    where: { OR: [{ absExpiresAt: { lt: week } }, { revokedAt: { lt: week } }] },
  });
  await db.loginAttempt.deleteMany({ where: { at: { lt: new Date(Date.now() - 30 * 24 * HOUR) } } });
}
