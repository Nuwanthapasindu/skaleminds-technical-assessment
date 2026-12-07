import { Prisma, type Db } from "@/lib/db";
import { auditSafe } from "./audit";
import { verifyAgainstDummy, verifyPassword } from "./password";
import { createSession, purgeStale } from "./session-store";
import {
  LOCKOUT_MINUTES,
  LOCKOUT_THRESHOLD,
  hashIdentifier,
  isThrottled,
  normaliseIdentifier,
  recordAttempt,
} from "./throttle";

export interface LoginInput {
  identifier: string;
  password: string;
  ip: string;
  userAgent?: string | null;
}

export type LoginResult =
  | { ok: true; token: string; maxAgeSeconds: number; employeeId: number; mustChangePassword: boolean }
  | { ok: false };

async function findAccount(db: Db, identifier: string) {
  const include = { credentials: true } as const;
  const byEmail = await db.employee.findFirst({
    where: { email: { equals: identifier, mode: "insensitive" }, credentials: { isNot: null } },
    include,
  });
  if (byEmail) return byEmail;
  return db.employee.findFirst({
    where: { empNo: { equals: identifier, mode: "insensitive" }, credentials: { isNot: null } },
    include,
  });
}

/**
 * Verify credentials. Every failure path returns the same `{ ok: false }` and
 * performs one password verification, so neither the response nor its timing
 * reveals whether the account exists, is inactive, locked or throttled.
 */
export async function attemptLogin(db: Db, input: LoginInput): Promise<LoginResult> {
  const identifier = normaliseIdentifier(input.identifier);
  const identHash = hashIdentifier(identifier);
  const { ip } = input;

  if (await isThrottled(db, identHash, ip)) {
    await verifyAgainstDummy(input.password);
    await recordAttempt(db, identHash, ip, false);
    await auditSafe({ action: "login.throttled", ip, detail: { identHash: identHash.slice(0, 12) } }, db);
    return { ok: false };
  }

  const account = await findAccount(db, identifier);
  const cred = account?.credentials;

  if (!account || !cred) {
    await verifyAgainstDummy(input.password);
    await recordAttempt(db, identHash, ip, false);
    await auditSafe({ action: "login.failed", ip, detail: { reason: "unknown" } }, db);
    return { ok: false };
  }

  const passwordOk = await verifyPassword(cred.passwordHash, input.password);

  if (cred.lockedUntil && cred.lockedUntil.getTime() > Date.now()) {
    await recordAttempt(db, identHash, ip, false);
    await auditSafe({ actorId: account.id, action: "login.blocked_locked", ip }, db);
    return { ok: false };
  }

  if (!passwordOk) {
    // Atomic: concurrent guesses cannot slip past the counter.
    const rows = await db.$queryRaw<{ locked: boolean }[]>(Prisma.sql`
      UPDATE credentials
         SET failed_attempts = CASE WHEN failed_attempts + 1 >= ${LOCKOUT_THRESHOLD}::int THEN 0 ELSE failed_attempts + 1 END,
             locked_until    = CASE WHEN failed_attempts + 1 >= ${LOCKOUT_THRESHOLD}::int
                                    THEN now() + make_interval(mins => ${LOCKOUT_MINUTES}::int) ELSE locked_until END
       WHERE employee_id = ${account.id}
       RETURNING (failed_attempts = 0) AS locked`);
    await recordAttempt(db, identHash, ip, false);
    await auditSafe(
      { actorId: account.id, action: rows[0]?.locked ? "login.lockout" : "login.failed", ip, detail: { reason: "bad_password" } },
      db,
    );
    return { ok: false };
  }

  if (!account.active) {
    await recordAttempt(db, identHash, ip, false);
    await auditSafe({ actorId: account.id, action: "login.failed", ip, detail: { reason: "inactive" } }, db);
    return { ok: false };
  }

  await db.credential.update({
    where: { employeeId: account.id },
    data: { failedAttempts: 0, lockedUntil: null },
  });
  // A fresh token on every login prevents session fixation.
  const session = await createSession(db, account.id, { ip, userAgent: input.userAgent });
  await recordAttempt(db, identHash, ip, true);
  await auditSafe({ actorId: account.id, action: "login.success", ip }, db);
  await purgeStale(db).catch(() => undefined);

  return {
    ok: true,
    token: session.token,
    maxAgeSeconds: session.maxAgeSeconds,
    employeeId: account.id,
    mustChangePassword: cred.mustChangePassword,
  };
}
