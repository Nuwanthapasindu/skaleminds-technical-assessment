import type { SessionUser } from "./session-store";

/**
 * Role-level permissions in one place. Object-level scoping (whose rows a user
 * may see) is enforced in SQL by src/lib/scope.ts; these answer "may this role
 * do this kind of thing at all".
 */
type Actor = Pick<SessionUser, "id" | "accessRole" | "isManager">;

export const isHr = (u: Actor) => u.accessRole === "hr_manager";
export const isGm = (u: Actor) => u.accessRole === "gm";

/** HR manager only; the GM has read-only access to structure. */
export const canUploadStructure = (u: Actor) => isHr(u);
export const canManageUsers = (u: Actor) => isHr(u);
export const canManageHolidays = (u: Actor) => isHr(u);
export const canMarkProof = (u: Actor) => isHr(u);
export const canAdjustBalances = (u: Actor) => isHr(u);
export const canViewStructure = (u: Actor) => isHr(u) || isGm(u);
export const canViewAllBalances = (u: Actor) => isHr(u) || isGm(u);
export const canOverrideNotice = (u: Actor) => isHr(u) || isGm(u);

export type DataScope = "org" | "team" | "self";

/** Anyone who oversees other people's leave. */
export const canViewLeaveHistory = (u: Actor) => isHr(u) || isGm(u) || u.isManager;

/** How wide a user's read access to leave data is. */
export function dataScope(u: Actor): DataScope {
  if (isHr(u) || isGm(u)) return "org";
  if (u.isManager) return "team";
  return "self";
}
