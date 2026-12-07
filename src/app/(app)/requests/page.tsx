import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/dal";
import { listMyRequests } from "@/lib/queries";
import {
  Badge,
  Button,
  EmptyState,
  LEAVE_LABEL,
  LeaveDot,
  PageHeader,
  StatusBadge,
  TableWrap,
  formatDateRange,
  formatDays,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { CancelButton } from "./cancel-button";

export const metadata: Metadata = { title: "My requests" };

export default async function RequestsPage() {
  const user = await requireUser();
  const rows = await listMyRequests(user.id);
  return (
    <>
      <PageHeader
        title="My requests"
        description="Every request you have made, with its status and who is deciding it. You can cancel a request while it is pending."
        actions={
          <Link href="/requests/new">
            <Button>New request</Button>
          </Link>
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="No requests yet">Your leave requests will appear here once you submit one.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                {["Ref", "Type", "Dates", "Days", "Status", "Waiting on", ""].map((h) => (
                  <th key={h} className={thClass} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${tdClass} font-mono text-xs`}>{r.ref}</td>
                  <td className={tdClass}>
                    <LeaveDot type={r.leaveType} />
                    {LEAVE_LABEL[r.leaveType]}
                    {r.halfDay ? <span className="ml-1 text-xs text-muted">(half day)</span> : null}
                  </td>
                  <td className={tdClass}>{formatDateRange(r.fromDate, r.toDate)}</td>
                  <td className={`${tdClass} tabular-nums`}>
                    {formatDays(r.requestedDays)}
                    {r.status === "approved" && r.noPayDays ? (
                      <span className="block text-xs text-muted">{formatDays(r.noPayDays)} no-pay</span>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={r.status} />
                      {r.shortNotice ? <Badge tone="warning">Short notice</Badge> : null}
                      {r.proofRequired && !r.proofReceived ? <Badge tone="neutral">Proof needed</Badge> : null}
                    </div>
                  </td>
                  <td className={tdClass}>{r.status === "pending" ? (r.currentApproverName ?? "—") : "—"}</td>
                  <td className={tdClass}>
                    {r.status === "pending" ? <CancelButton requestId={r.id} label={r.ref} /> : null}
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
