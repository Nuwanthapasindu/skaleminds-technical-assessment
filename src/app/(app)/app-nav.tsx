import { requireUser } from "@/lib/auth/dal";
import { canManageHolidays, canManageUsers, canViewAllBalances, canViewLeaveHistory, canViewStructure } from "@/lib/auth/policy";
import { countPendingFor } from "@/lib/queries";
import { NavLink } from "@/components/nav-link";
import { logoutAction } from "../account/password/actions";

export async function AppNav() {
  const user = await requireUser();
  const isApprover = user.isManager || user.accessRole !== "employee";
  const pending = isApprover ? await countPendingFor(user) : 0;

  const roleLabel =
    user.accessRole === "hr_manager" ? "HR manager" : user.accessRole === "gm" ? "General manager" : user.isManager ? "Manager" : "Employee";

  return (
    <aside className="border-b border-border bg-surface lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
      <div className="flex items-center justify-between gap-3 px-4 py-3 lg:flex-col lg:items-start lg:px-5 lg:py-5">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-fg">ABC</div>
          <div className="leading-tight">
            <p className="text-sm font-semibold">ABC Leave</p>
            <p className="text-xs text-muted">{roleLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-right lg:hidden">
          <span className="max-w-32 truncate text-xs text-muted">{user.name}</span>
        </div>
      </div>
      <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible lg:pb-0">
        <NavLink href="/dashboard">Dashboard</NavLink>
        <NavLink href="/balances">My balances</NavLink>
        <NavLink href="/requests/new">New request</NavLink>
        <NavLink href="/requests">My requests</NavLink>
        {isApprover ? (
          <NavLink href="/approvals" badge={pending}>
            Approvals
          </NavLink>
        ) : null}
        {canViewLeaveHistory(user) ? <NavLink href="/leave-history">Leave history</NavLink> : null}
        {canViewStructure(user) || canViewAllBalances(user) || canManageUsers(user) || canManageHolidays(user) ? (
          <p className="hidden px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted lg:block">Administration</p>
        ) : null}
        {canViewStructure(user) ? <NavLink href="/admin/structure">Company structure</NavLink> : null}
        {canManageUsers(user) ? <NavLink href="/admin/users">Employees & accounts</NavLink> : null}
        {canViewAllBalances(user) ? <NavLink href="/admin/balances">All balances</NavLink> : null}
        {canManageHolidays(user) ? <NavLink href="/admin/holidays">Holidays</NavLink> : null}
      </nav>
      <div className="mt-auto hidden border-t border-border p-4 lg:absolute lg:bottom-0 lg:left-0 lg:block lg:w-64">
        <p className="truncate text-sm font-medium">{user.name}</p>
        <p className="mb-3 text-xs text-muted">{user.empNo}</p>
        <div className="flex gap-2">
          <a href="/account/password" className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-2">
            Password
          </a>
          <form action={logoutAction}>
            <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-2">
              Sign out
            </button>
          </form>
        </div>
      </div>
      <form action={logoutAction} className="px-4 pb-3 lg:hidden">
        <button type="submit" className="text-xs text-muted underline underline-offset-2">
          Sign out
        </button>
      </form>
    </aside>
  );
}
