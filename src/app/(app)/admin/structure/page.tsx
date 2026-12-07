import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/dal";
import { canUploadStructure } from "@/lib/auth/policy";
import { loadStructure } from "@/lib/admin";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui";
import { UploadPanel } from "./upload-panel";

export const metadata: Metadata = { title: "Company structure" };

export default async function StructurePage() {
  const user = await requireRole("hr_manager", "gm");
  const structure = await loadStructure();
  const canUpload = canUploadStructure(user);

  return (
    <>
      <PageHeader
        title="Company structure"
        description={`${structure.departments.length} departments · ${structure.totalEmployees} active employees. ${
          canUpload ? "Upload the Excel workbook to create or update departments, teams, employees and opening balances." : "Read-only view; only the HR manager can change the structure."
        }`}
      />
      {canUpload ? (
        <div className="mb-6">
          <UploadPanel />
        </div>
      ) : (
        <div className="mb-6">
          <Alert tone="neutral">You can view the structure. Uploads are limited to the HR manager.</Alert>
        </div>
      )}
      {structure.departments.length === 0 ? (
        <EmptyState title="No structure yet">
          {canUpload ? "Upload the workbook above to create departments and teams." : "The HR manager has not uploaded the structure yet."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {structure.departments.map((d) => (
            <Card key={d.id} title={d.name} description={`${d.headcount} employee${d.headcount === 1 ? "" : "s"}`}>
              <ul className="divide-y divide-border text-sm">
                {d.teams.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-3 py-2">
                    <div>
                      <p className="font-medium">{t.name}</p>
                      <p className="text-xs text-muted">
                        {t.manager ? `Manager: ${t.manager}` : "No manager recorded"}
                        {t.location ? ` · ${t.location}` : ""}
                      </p>
                    </div>
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs tabular-nums">{t.headcount}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
