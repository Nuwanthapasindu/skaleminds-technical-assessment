import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/dal";
import { canViewLeaveHistory, dataScope } from "@/lib/auth/policy";
import { HISTORY_STATUSES, listRequestHistory, type HistoryRow, type HistoryStep } from "@/lib/queries";
import {
  Badge,
  EmptyState,
  LEAVE_LABEL,
  LeaveDot,
  PageHeader,
  StatusBadge,
  TableWrap,
  cx,
  formatDate,
  formatDateRange,
  formatDays,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui";

export const metadata: Metadata = { title: "Leave history" };

type Status = (typeof HISTORY_STATUSES)[number];

const FILTER_LABEL: Record<Status, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

function href(status: Status | undefined, page = 1) {
  return { pathname: "/leave-history", query: { ...(status ? { status } : {}), ...(page > 1 ? { page } : {}) } };
}

/** What happened (or is happening) at one approval step. */
function stepText(request: HistoryRow, step: HistoryStep): string {
  if (step.decision !== "pending") {
    const when = step.decidedAt ? ` ${formatDate(step.decidedAt)}` : "";
    return `${step.decision}${when}`;
  }
  if (request.status !== "pending") return "not decided";
  return step.stepNo === request.currentStep ? "waiting" : "next";
}

export default async function LeaveHistoryPage({ searchParams }: PageProps<"/leave-history">) {
  const user = await requireUser();
  if (!canViewLeaveHistory(user)) notFound();

  const sp = await searchParams;
  const status = HISTORY_STATUSES.find((s) => s === sp.status);
  const requested = typeof sp.page === "string" && /^\d{1,6}$/.test(sp.page) ? Number(sp.page) : 1;
  const { rows, counts, page, pages } = await listRequestHistory(user, { status, page: requested });
  const total = Object.values(counts).reduce((a, n) => a + n, 0);

  const filters = [
    { key: undefined, label: "All", count: total },
    ...HISTORY_STATUSES.map((s) => ({ key: s, label: FILTER_LABEL[s], count: counts[s] })),
  ];

  return (
    <>
      <PageHeader
        title="Leave history"
        description={
          dataScope(user) === "org"
            ? "Every leave request in the company, with who decided it and when."
            : "Every leave request from the people who report to you, with who decided it and when."
        }
      />
      <nav aria-label="Filter by status" className="mb-4 flex flex-wrap gap-2">
        {filters.map((f) => (
          <Link
            key={f.label}
            href={href(f.key)}
            aria-current={f.key === status ? "page" : undefined}
            className={cx(
              "rounded-lg border px-3 py-1.5 text-sm font-medium",
              f.key === status ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-muted hover:bg-surface-2",
            )}
          >
            {f.label} <span className="tabular-nums">({f.count})</span>
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <EmptyState title="No requests">Nothing to show for this filter yet.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                {["Ref", "Employee", "Leave", "Days", "Status", "Approval history"].map((h) => (
                  <th key={h} className={thClass} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${tdClass} whitespace-nowrap font-mono text-xs`}>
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
                    {r.reason ? <p className="mt-1 max-w-56 break-words text-xs text-muted">“{r.reason}”</p> : null}
                  </td>
                  <td className={`${tdClass} tabular-nums`}>
                    {formatDays(r.requestedDays)}
                    {r.status === "approved" && r.noPayDays ? (
                      <span className="block text-xs text-muted">{formatDays(r.noPayDays)} no-pay</span>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={r.status} />
                      {r.shortNotice ? <Badge tone="warning">Short notice</Badge> : null}
                      {r.proofRequired ? (
                        <Badge tone={r.proofReceived ? "success" : "neutral"}>
                          {r.proofReceived ? "Proof received" : "Proof needed"}
                        </Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className={tdClass}>
                    <ol className="space-y-1 text-xs">
                      {r.steps.map((s) => (
                        <li key={s.stepNo}>
                          <span className="font-medium">
                            {s.stepNo}. {s.approverName}
                          </span>{" "}
                          <span className="text-muted">
                            {stepText(r, s)}
                            {s.onBehalf && s.actedByName ? `, by ${s.actedByName} on their behalf` : ""}
                            {s.override ? ", notice rule overridden" : ""}
                          </span>
                          {s.comment ? <span className="block max-w-64 break-words text-muted">“{s.comment}”</span> : null}
                        </li>
                      ))}
                    </ol>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      {pages > 1 ? (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? (
            <Link href={href(status, page - 1)} className="font-medium text-primary">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={href(status, page + 1)} className="font-medium text-primary">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </>
  );
}
