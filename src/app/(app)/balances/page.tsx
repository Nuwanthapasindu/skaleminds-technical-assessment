import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/dal";
import { todayInCompanyTz } from "@/lib/env";
import { getBalanceSummary, loadPerson } from "@/lib/queries";
import { Alert, Card, LEAVE_LABEL, LeaveDot, PageHeader, formatDays } from "@/components/ui";

export const metadata: Metadata = { title: "My balances" };

export default async function BalancesPage() {
  const user = await requireUser();
  const today = todayInCompanyTz();
  const year = Number(today.slice(0, 4));
  const me = await loadPerson(user.id);
  if (!me) return null;
  const summary = await getBalanceSummary(me, year, today);
  const annual = summary.lines.find((l) => l.leaveType === "annual");

  return (
    <>
      <PageHeader
        title="My balances"
        description={`Leave year ${year} (1 January to 31 December). Balances are the sum of your entitlement, carry-forward and adjustments, less approved leave.`}
      />
      {annual && annual.carryForward > 0 ? (
        <div className="mb-4">
          <Alert tone="warning">
            You carried {formatDays(annual.carryForward)} annual day(s) forward from last year. They must be used before 31 March {year}.
          </Alert>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-3">
        {summary.lines.map((line) => {
          const total = line.entitlement + line.carryForward + line.adjustments;
          const pct = total > 0 ? Math.min(100, Math.max(0, (line.remaining / total) * 100)) : 0;
          return (
            <Card key={line.leaveType}>
              <p className="flex items-center text-sm font-medium text-muted">
                <LeaveDot type={line.leaveType} />
                {LEAVE_LABEL[line.leaveType]} leave
              </p>
              <p className="mt-2 text-4xl font-semibold tabular-nums">
                {formatDays(line.remaining)}
                <span className="ml-1 text-base font-normal text-muted">days left</span>
              </p>
              <div
                className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2"
                role="img"
                aria-label={`${formatDays(line.remaining)} of ${formatDays(total)} days remaining`}
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted">Entitlement</dt>
                <dd className="text-right tabular-nums">{formatDays(line.entitlement)}</dd>
                {line.leaveType === "annual" ? (
                  <>
                    <dt className="text-muted">Carried forward</dt>
                    <dd className="text-right tabular-nums">{formatDays(line.carryForward)}</dd>
                  </>
                ) : null}
                {line.adjustments !== 0 ? (
                  <>
                    <dt className="text-muted">Adjustments</dt>
                    <dd className="text-right tabular-nums">{line.adjustments > 0 ? "+" : ""}{formatDays(line.adjustments)}</dd>
                  </>
                ) : null}
                <dt className="text-muted">Taken</dt>
                <dd className="text-right tabular-nums">{formatDays(line.taken)}</dd>
                <dt className="text-muted">Pending approval</dt>
                <dd className="text-right tabular-nums">{formatDays(line.pending)}</dd>
              </dl>
            </Card>
          );
        })}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card title="No-pay leave taken">
          <p className="text-3xl font-semibold tabular-nums">{formatDays(summary.noPayTaken)} <span className="text-base font-normal text-muted">days this year</span></p>
          <p className="mt-2 text-sm text-muted">Days beyond your balance are recorded as no-pay leave when a request is approved.</p>
        </Card>
        <Card title="Good to know">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            <li>Pending requests do not reserve days; the paid / no-pay split is worked out at final approval.</li>
            <li>Annual leave needs 3 working days&apos; notice unless the HR manager or GM approves an exception.</li>
            <li>A medical request of more than 2 days needs proof. HR will mark it received.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
