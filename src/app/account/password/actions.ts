"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, withTx } from "@/lib/db";
import { getActionUser } from "@/lib/auth/dal";
import { clearSessionCookie, getClientIp, getUserAgent, readSessionCookie, setSessionCookie } from "@/lib/auth/cookie";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/auth/password";
import { createSession, revokeAllSessions, revokeSession } from "@/lib/auth/session-store";
import { hashIdentifier, isThrottled, recordAttempt } from "@/lib/auth/throttle";
import { auditSafe, writeAudit } from "@/lib/auth/audit";

export interface PasswordState {
  error?: string;
  problems?: string[];
}

const schema = z.object({
  current: z.string().min(1).max(256),
  next: z.string().min(1).max(512),
  confirm: z.string().min(1).max(512),
});

export async function changePasswordAction(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const user = await getActionUser({ allowMustChangePassword: true });
  if (!user) redirect("/login");

  const parsed = schema.safeParse({
    current: formData.get("current"),
    next: formData.get("next"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return { error: "Fill in all three fields." };
  const { current, next, confirm } = parsed.data;
  if (next !== confirm) return { error: "The new passwords do not match." };

  const ip = await getClientIp();
  const pool = getDb();
  // Guessing the current password from a hijacked session is throttled like a login.
  const guardKey = hashIdentifier(`pwchange:${user.id}`);
  const guardIp = `pwchange:${user.id}`;
  if (await isThrottled(pool, guardKey, guardIp)) {
    return { error: "Too many attempts. Try again in a few minutes." };
  }

  const cred = await pool.credential.findUnique({ where: { employeeId: user.id }, select: { passwordHash: true } });
  const currentOk = cred ? await verifyPassword(cred.passwordHash, current) : false;
  if (!currentOk) {
    await recordAttempt(pool, guardKey, guardIp, false);
    await auditSafe({ actorId: user.id, action: "password.change_failed", ip });
    return { error: "Your current password is not correct." };
  }

  const problems = validatePassword(next, { empNo: user.empNo, name: user.name, email: user.email });
  if (next === current) problems.push("Choose a password different from the current one.");
  if (problems.length) return { problems };

  const newHash = await hashPassword(next);
  const old = await readSessionCookie();
  const session = await withTx(async (tx) => {
    await tx.credential.update({
      where: { employeeId: user.id },
      data: {
        passwordHash: newHash,
        mustChangePassword: false,
        passwordChangedAt: new Date(),
        failedAttempts: 0,
        lockedUntil: null,
      },
    });
    // Every other session (and the old token) dies; the user continues on a fresh one.
    await revokeAllSessions(tx, user.id);
    if (old) await revokeSession(tx, old);
    await writeAudit(tx, { actorId: user.id, action: "password.changed", targetType: "employee", targetId: user.id, ip });
    return createSession(tx, user.id, { ip, userAgent: await getUserAgent() });
  });

  await setSessionCookie(session.token, session.maxAgeSeconds);
  redirect("/dashboard");
}

export async function logoutAction(): Promise<void> {
  const token = await readSessionCookie();
  const user = await getActionUser({ allowMustChangePassword: true });
  if (token) await revokeSession(getDb(), token);
  if (user) await auditSafe({ actorId: user.id, action: "logout", ip: await getClientIp() });
  await clearSessionCookie();
  redirect("/login");
}
