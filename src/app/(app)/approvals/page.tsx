import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/dal";
import { listApprovalsFor } from "@/lib/queries";
import {
  Badge,
  EmptyState,
  LEAVE_LABEL,
  LeaveDot,
  PageHeader,
  TableWrap,
  formatDate,
  formatDateRange,
  formatDays,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { DecisionForm } from "./decision-form";

export const metadata: Metadata = { title: "Approvals" };

export default async function ApprovalsPage() {
  const user = await requireUser();
  const items = await listApprovalsFor(user);
  const isHr = user.accessRole === "hr_manager";

  return (
    <>
      <PageHeader
        title="Approvals"
        description={
          isHr
            ? "Requests waiting on you, plus every other pending request, which you can decide on behalf of an absent approver."
            : "Requests from your team that are waiting for your decision."
        }
      />
      {items.length === 0 ? (
        <EmptyState title="Nothing waiting for you">New requests that need your decision will appear here.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                {["Ref", "Employee", "Leave", "Days", "Flags", "Route", "Decision"].map((h) => (
                  <th key={h} className={thClass} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className={`${tdClass} font-mono text-xs`}>
                    {r.ref}
                    <span className="mt-1 block font-sans text-muted">{formatDate(r.submittedAt)}</span>
                  </td>
                  <td className={tdClass}>
                    <p className="font-medium">{r.employeeName}</p>
                    <p className="text-xs text-muted">
                      {r.empNo}
                      {r.department ? ` · ${r.department}` : ""}
                      {r.team && r.team !== r.department ? ` / ${r.team}` : ""}
                    </p>
                  </td>
                  <td className={tdClass}>
                    <p>
                      <LeaveDot type={r.leaveType} />
                      {LEAVE_LABEL[r.leaveType]}
                      {r.halfDay ? <span className="ml-1 text-xs text-muted">(half day)</span> : null}
                    </p>
                    <p className="text-xs text-muted">{formatDateRange(r.fromDate, r.toDate)}</p>
                    {r.reason ? <p className="mt-1 max-w-56 text-xs text-muted">“{r.reason}”</p> : null}
                  </td>
                  <td className={`${tdClass} tabular-nums`}>
                    {formatDays(r.requestedDays)}
                    <span className="block text-xs text-muted">
                      {formatDays(r.previewPaid)} paid
                      {r.previewNoPay > 0 ? ` · ${formatDays(r.previewNoPay)} no-pay` : ""}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-col items-start gap-1">
                      {r.shortNotice ? <Badge tone="warning">Short notice</Badge> : null}
                      {r.proofRequired ? (
                        <Badge tone={r.proofReceived ? "success" : "neutral"}>
                          {r.proofReceived ? "Proof received" : "Proof needed"}
                        </Badge>
                      ) : null}
                      {r.onBehalf ? <Badge tone="primary">On behalf of {r.assignedApproverName}</Badge> : null}
                    </div>
                  </td>
                  <td className={tdClass}>
                    <ol className="space-y-0.5 text-xs">
                      {r.steps.map((s) => (
                        <li key={s.stepNo} className={s.stepNo === r.stepNo ? "font-semibold" : "text-muted"}>
                          {s.stepNo}. {s.approverName}
                          {s.decision !== "pending" ? ` (${s.decision})` : ""}
                        </li>
                      ))}
                    </ol>
                  </td>
                  <td className={`${tdClass} min-w-64`}>
                    <DecisionForm
                      requestId={r.id}
                      canOverride={r.canOverride}
                      shortNotice={r.shortNotice}
                      proofPending={r.proofRequired && !r.proofReceived}
                      canMarkProof={isHr}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}
