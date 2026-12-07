import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { readSessionCookie } from "./cookie";
import { validateSession, type SessionUser } from "./session-store";

export type { SessionUser } from "./session-store";

/**
 * The single place a session is resolved. Validated against the database on
 * every request (memoised per request), so revocation, deactivation and
 * expiry take effect immediately. The proxy only checks that a cookie exists.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = await readSessionCookie();
  if (!token) return null;
  return validateSession(getDb(), token);
});

export interface RequireUserOptions {
  /** The password-change page itself must be reachable while a change is forced. */
  allowMustChangePassword?: boolean;
}

export async function requireUser(options: RequireUserOptions = {}): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !options.allowMustChangePassword) {
    redirect("/account/password");
  }
  return user;
}

export type RoleName = "hr_manager" | "gm" | "manager";

function hasRole(user: SessionUser, role: RoleName): boolean {
  if (role === "manager") return user.isManager;
  return user.accessRole === role;
}

/** Pages: users without one of the roles get a 404, not a "forbidden" hint. */
export async function requireRole(...roles: RoleName[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.some((r) => hasRole(user, r))) notFound();
  return user;
}

/**
 * Server Actions / route handlers: resolve the user without redirecting, so the
 * caller can return a structured error.
 */
export async function getActionUser(options: RequireUserOptions = {}): Promise<SessionUser | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.mustChangePassword && !options.allowMustChangePassword) return null;
  return user;
}

export function userHasRole(user: SessionUser, ...roles: RoleName[]): boolean {
  return roles.some((r) => hasRole(user, r));
}
