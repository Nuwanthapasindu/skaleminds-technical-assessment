"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applyStructureAction, discardStructureAction, previewStructureAction } from "../actions";
import type { ImportReport } from "@/lib/structure-import/types";
import type { ApplyResult } from "@/lib/structure-import/apply";
import { toCsv } from "@/lib/csv";
import { Alert, Badge, Button, Card, Input } from "@/components/ui";

interface Preview {
  batchId: number | null;
  report: ImportReport;
  canApply: boolean;
  filename: string;
}

function downloadCsv(name: string, rows: Array<Array<string | number>>) {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function UploadPanel() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [applied, setApplied] = useState<ApplyResult | null>(null);

  function onPreview(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return setError("Choose an .xlsx file first.");
    setError(null);
    setApplied(null);
    const fd = new FormData();
    fd.set("file", file);
    start(async () => {
      const res = await previewStructureAction(fd);
      if (!res.ok) {
        setPreview(null);
        return setError(res.error);
      }
      setPreview({ batchId: res.batchId, report: res.report, canApply: res.canApply, filename: file.name });
    });
  }

  function onApply() {
    if (!preview?.batchId) return;
    setError(null);
    start(async () => {
      const res = await applyStructureAction(preview.batchId);
      if (!res.ok) return setError(res.error);
      setApplied(res);
      setPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    });
  }

  function onDiscard() {
    if (preview?.batchId) start(async () => void (await discardStructureAction(preview.batchId)));
    setPreview(null);
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const r = preview?.report;

  return (
    <div className="space-y-4">
      <Card
        title="Upload company structure"
        description="Upload the workbook (sheets “Leave Balances” and “Departments”). You will see a full preview and a balance reconciliation first; nothing is saved until you confirm."
      >
        <form onSubmit={onPreview} className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <label htmlFor="structure-file" className="mb-1 block text-sm font-medium">
              Excel workbook (.xlsx, up to 5 MB)
            </label>
            <Input
              id="structure-file"
              ref={fileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="file:mr-3 file:rounded-md file:border-0 file:bg-primary-soft file:px-3 file:py-1 file:text-sm file:font-medium file:text-primary"
            />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Preview upload"}
          </Button>
        </form>
        {error ? (
          <div className="mt-3">
            <Alert tone="danger">{error}</Alert>
          </div>
        ) : null}
      </Card>

      {r ? (
        <Card
          title={`Preview of ${preview!.filename}`}
          description={r.asOf ? `Balances as at ${r.asOf}` : undefined}
          actions={
            <div className="flex gap-2">
              <Button tone="secondary" onClick={onDiscard} disabled={pending}>
                Discard
              </Button>
              <Button onClick={onApply} disabled={pending || !preview!.canApply}>
                {pending ? "Applying…" : "Confirm and apply"}
              </Button>
            </div>
          }
        >
          <dl className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              ["Employees", `${r.counts.employees} (${r.counts.newEmployees} new)`],
              ["Departments", `${r.counts.departments} (${r.counts.newDepartments} new)`],
              ["Teams", `${r.counts.teams} (${r.counts.newTeams} new)`],
              [
                "Balance check",
                r.reconciliation
                  ? r.reconciliation.differences.length === 0
                    ? `${r.reconciliation.checked} reconciled`
                    : `${r.reconciliation.differences.length} differences`
                  : "No balances in file",
              ],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-surface-2 p-3">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="mt-0.5 font-semibold">{v}</dd>
              </div>
            ))}
          </dl>

          {r.errors.length ? (
            <div className="mb-4">
              <Alert tone="danger">
                <p className="mb-1 font-medium">Fix these before importing ({r.errors.length}):</p>
                <ul className="max-h-56 list-disc space-y-0.5 overflow-auto pl-5">
                  {r.errors.slice(0, 100).map((e, i) => (
                    <li key={i}>
                      {e.sheet ? `${e.sheet}, ` : ""}
                      {e.row ? `row ${e.row}: ` : ""}
                      {e.message}
                    </li>
                  ))}
                </ul>
              </Alert>
            </div>
          ) : (
            <div className="mb-4">
              <Alert tone="success">No blocking problems. Review the structure below, then confirm.</Alert>
            </div>
          )}

          {r.reconciliation?.differences.length ? (
            <div className="mb-4 overflow-x-auto rounded-lg border border-border text-sm">
              <table className="w-full text-left">
                <thead className="bg-surface-2 text-xs uppercase text-muted">
                  <tr>
                    {["Employee", "Leave", "Rules say", "Workbook says"].map((h) => (
                      <th key={h} className="px-3 py-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.reconciliation.differences.slice(0, 50).map((d, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-3 py-1.5">{d.empNo} {d.name}</td>
                      <td className="px-3 py-1.5 capitalize">{d.leaveType}</td>
                      <td className="px-3 py-1.5 tabular-nums">{d.computed}</td>
                      <td className="px-3 py-1.5 tabular-nums">{d.workbook}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {r.warnings.length ? (
            <details className="mb-4 text-sm">
              <summary className="cursor-pointer font-medium">
                {r.warnings.length} warning{r.warnings.length === 1 ? "" : "s"} (do not block the import)
              </summary>
              <ul className="mt-2 max-h-40 list-disc space-y-0.5 overflow-auto pl-5 text-muted">
                {r.warnings.slice(0, 100).map((w, i) => (
                  <li key={i}>
                    {w.row ? `row ${w.row}: ` : ""}
                    {w.message}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {r.tree.map((d) => (
              <div key={d.department} className="rounded-lg border border-border p-3 text-sm">
                <p className="mb-1 font-semibold">{d.department}</p>
                <ul className="space-y-0.5">
                  {d.teams.map((t) => (
                    <li key={t.team} className="flex justify-between gap-2">
                      <span>
                        {t.team}
                        {t.manager ? <span className="text-muted"> · {t.manager}</span> : null}
                      </span>
                      <span className="tabular-nums text-muted">{t.headcount}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {applied ? (
        <Card title="Upload applied">
          <p className="text-sm">
            Saved {applied.counts.employees} employees, {applied.counts.departments} departments and {applied.counts.teams} teams
            {applied.counts.ledgerRows ? `, with ${applied.counts.ledgerRows} opening balance entries` : ""}.{" "}
            {applied.counts.accounts} new account{applied.counts.accounts === 1 ? "" : "s"} created.
          </p>
          {applied.credentials.length ? (
            <div className="mt-3 space-y-3">
              <Alert tone="warning">
                Temporary passwords are shown <strong>only once</strong> and are not stored in readable form. Download the
                sheet now and hand each person theirs securely. They must change it at first sign-in. If this page is
                closed, reset passwords individually under Employees &amp; accounts.
              </Alert>
              <div className="flex items-center gap-3">
                <Button
                  onClick={() =>
                    downloadCsv("temporary-passwords.csv", [
                      ["Emp No", "Name", "Temporary password"],
                      ...applied.credentials.map((c) => [c.empNo, c.name, c.tempPassword]),
                    ])
                  }
                >
                  Download credentials (.csv)
                </Button>
                <Badge tone="neutral">{applied.credentials.length} accounts</Badge>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
