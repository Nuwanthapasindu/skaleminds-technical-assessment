import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/dal";
import { canAdjustBalances } from "@/lib/auth/policy";
import { getDb } from "@/lib/db";
import { todayInCompanyTz } from "@/lib/env";
import { loadAllBalances } from "@/lib/balances-report";
import { Button, Card, EmptyState, PageHeader, Select, TableWrap, formatDays, tableClass, tdClass, thClass } from "@/components/ui";
import { AdjustForm } from "./adjust-form";

export const metadata: Metadata = { title: "All balances" };

export default async function AllBalancesPage({ searchParams }: PageProps<"/admin/balances">) {
  const user = await requireRole("hr_manager", "gm");
  const sp = await searchParams;
  const dept = typeof sp.dept === "string" && /^\d+$/.test(sp.dept) ? Number(sp.dept) : undefined;
  const today = todayInCompanyTz();
  const year = Number(today.slice(0, 4));

  const [rows, departments] = await Promise.all([
    loadAllBalances(year, today, { departmentId: dept }),
    getDb().department.findMany({ orderBy: { name: "asc" } }),
  ]);
  const canAdjust = canAdjustBalances(user);

  return (
    <>
      <PageHeader title="All balances" description={`Remaining leave for every active employee, ${year}. Computed from entitlement rules and the ledger.`} />
      <form method="get" className="mb-4 flex items-center gap-2">
        <Select name="dept" defaultValue={dept ? String(dept) : ""} aria-label="Department" className="w-56!">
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
      {canAdjust ? (
        <div className="mb-6">
          <Card title="Adjust a balance" description="Adds a dated, audited entry to the ledger; existing entries are never edited.">
            <AdjustForm year={year} employees={rows.map((r) => ({ id: r.id, label: `${r.empNo} · ${r.name}` }))} />
          </Card>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title="No employees">Upload the company structure to see balances.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                {["Employee", "Department", "Annual", "Casual", "Medical", "No-pay taken"].map((h) => (
                  <th key={h} className={thClass} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={tdClass}>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-muted">{r.empNo}</p>
                  </td>
                  <td className={tdClass}>
                    {r.department ?? "—"}
                    {r.team && r.team !== r.department ? <span className="block text-xs text-muted">{r.team}</span> : null}
                  </td>
                  {[r.annual, r.casual, r.medical].map((v, i) => (
                    <td key={i} className={`${tdClass} tabular-nums ${v <= 0 ? "text-danger" : ""}`}>
                      {formatDays(v)}
                    </td>
                  ))}
                  <td className={`${tdClass} tabular-nums`}>{formatDays(r.noPayTaken)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}
