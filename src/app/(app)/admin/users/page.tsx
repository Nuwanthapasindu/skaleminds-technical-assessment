import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth/dal";
import { listEmployees } from "@/lib/admin";
import { getDb } from "@/lib/db";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  PageHeader,
  Select,
  TableWrap,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { EmailEditor, RowActions } from "./user-controls";

export const metadata: Metadata = { title: "Employees & accounts" };

const ROLE_LABEL: Record<string, string> = { hr_manager: "HR manager", gm: "General manager", employee: "" };

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const user = await requireRole("hr_manager");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const dept = typeof sp.dept === "string" && /^\d+$/.test(sp.dept) ? Number(sp.dept) : undefined;
  const page = typeof sp.page === "string" && /^\d+$/.test(sp.page) ? Math.min(Number(sp.page), 1000) : 1;

  const [{ items, total, pageSize }, departments] = await Promise.all([
    listEmployees({ q, departmentId: dept, page }),
    getDb().department.findMany({ orderBy: { name: "asc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const link = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (dept) params.set("dept", String(dept));
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return `/admin/users${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <PageHeader
        title="Employees & accounts"
        description="Set work emails, reset passwords and deactivate leavers. Everyone can sign in with their employee number until an email is added."
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
        <Input name="q" defaultValue={q} placeholder="Search name, emp no or email" aria-label="Search" className="w-64!" maxLength={100} />
        <Select name="dept" defaultValue={dept ? String(dept) : ""} aria-label="Department" className="w-48!">
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        <Button type="submit" tone="secondary">
          Filter
        </Button>
      </form>
      {items.length === 0 ? (
        <EmptyState title="No employees found">Upload the company structure first, or widen the search.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                {["Employee", "Department", "Email", "Status", "Actions"].map((h) => (
                  <th key={h} className={thClass} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.id}>
                  <td className={tdClass}>
                    <p className="font-medium">{e.name}</p>
                    <p className="text-xs text-muted">
                      {e.empNo}
                      {e.designation ? ` · ${e.designation}` : ""}
                    </p>
                    {ROLE_LABEL[e.accessRole] ? <Badge tone="primary">{ROLE_LABEL[e.accessRole]}</Badge> : null}
                  </td>
                  <td className={tdClass}>
                    {e.department ?? "—"}
                    {e.team && e.team !== e.department ? <span className="block text-xs text-muted">{e.team}</span> : null}
                  </td>
                  <td className={tdClass}>
                    <EmailEditor employeeId={e.id} email={e.email} label={e.name} />
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-col items-start gap-1">
                      <Badge tone={e.active ? "success" : "neutral"}>{e.active ? "Active" : "Inactive"}</Badge>
                      {!e.hasLogin ? <Badge tone="warning">No login</Badge> : e.mustChangePassword ? <Badge tone="warning">Temp password</Badge> : null}
                      {e.locked ? <Badge tone="danger">Locked</Badge> : null}
                    </div>
                  </td>
                  <td className={`${tdClass} min-w-52`}>
                    <RowActions employeeId={e.id} empNo={e.empNo} name={e.name} active={e.active} canReset={e.id !== user.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <nav className="mt-4 flex items-center justify-between text-sm text-muted" aria-label="Pagination">
        <span>
          {total} employee{total === 1 ? "" : "s"} · page {Math.min(page, pages)} of {pages}
        </span>
        <span className="flex gap-3">
          {page > 1 ? <Link href={link(page - 1)} className="underline">Previous</Link> : null}
          {page < pages ? <Link href={link(page + 1)} className="underline">Next</Link> : null}
        </span>
      </nav>
    </>
  );
}
