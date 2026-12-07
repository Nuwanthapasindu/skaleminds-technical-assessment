import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/dal";
import { todayInCompanyTz } from "@/lib/env";
import { loadDashboard, type DashboardData, type OrgSection, type OwnSection, type TeamSection } from "@/lib/dashboard";
import { HorizontalBars, StackedMonthly } from "@/components/charts";
import { LEAVE_SERIES } from "@/components/chart-series";
import { HeatStrip, Ring, SegmentedBar, StatTile } from "@/components/dash";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  LEAVE_LABEL,
  LeaveDot,
  PageHeader,
  Select,
  StatusBadge,
  TableWrap,
  formatDate,
  formatDateRange,
  formatDays,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui";

export const metadata: Metadata = { title: "Dashboard" };

const toInt = (v: string | string[] | undefined) => (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : undefined);

const STATUS_SEGMENTS = (c: Record<string, number>) => [
  { key: "approved", label: "Approved", value: c.approved ?? 0, color: "var(--success)" },
  { key: "pending", label: "Pending", value: c.pending ?? 0, color: "var(--warning)" },
  { key: "rejected", label: "Rejected", value: c.rejected ?? 0, color: "var(--danger)" },
  { key: "cancelled", label: "Cancelled", value: c.cancelled ?? 0, color: "var(--muted)" },
];

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const sp = await searchParams;
  const data = await loadDashboard(
    user,
    { departmentId: toInt(sp.dept), teamId: toInt(sp.team) },
    todayInCompanyTz(),
  );
  const hour = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Colombo" }));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <>
      <PageHeader
        title={`${greeting}, ${data.firstName}`}
        description={`${formatDate(data.today)} · leave year ${data.year}`}
        actions={
          <Link href="/requests/new">
            <Button>New request</Button>
          </Link>
        }
      />
      <div className="space-y-10">
        {data.org ? <OrgView org={data.org} year={data.year} /> : null}
        {data.team ? <TeamView team={data.team} /> : null}
        <OwnView own={data.own} year={data.year} heading={data.scope === "self" ? null : "My leave"} />
      </div>
    </>
  );
}

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="text-xl font-semibold tracking-tight">{children}</h2>
      {sub ? <p className="text-sm text-muted">{sub}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Organisation (HR manager, GM)
// ---------------------------------------------------------------------------

function OrgView({ org, year }: { org: OrgSection; year: number }) {
  const { kpis } = org;
  return (
    <section aria-labelledby="org-h">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div id="org-h">
          <h2 className="text-xl font-semibold tracking-tight">Organisation overview</h2>
          <p className="text-sm text-muted">{org.scopeLabel}</p>
        </div>
        <form method="get" className="flex flex-wrap items-center gap-2">
          <Select name="dept" defaultValue={org.filters.departmentId ? String(org.filters.departmentId) : ""} aria-label="Department" className="w-48!">
            <option value="">All departments</option>
            {org.options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <Select name="team" defaultValue={org.filters.teamId ? String(org.filters.teamId) : ""} aria-label="Team" className="w-48!">
            <option value="">All teams</option>
            {org.options.departments.map((d) => (
              <optgroup key={d.id} label={d.name}>
                {org.options.teams
                  .filter((t) => t.departmentId === d.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
          <Button type="submit" tone="secondary">
            Apply
          </Button>
          {org.filters.departmentId || org.filters.teamId ? (
            <Link href="/dashboard" className="text-sm text-muted underline">
              Clear
            </Link>
          ) : null}
        </form>
      </div>

      {kpis.stuckPending > 0 ? (
        <div className="mb-4">
          <Alert tone="warning">
            {kpis.stuckPending} request{kpis.stuckPending === 1 ? " is" : "s are"} still pending after the leave dates started. Chase the approver or
            decide on their behalf in <Link href="/approvals" className="underline">Approvals</Link>.
          </Alert>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <StatTile label="Active employees" value={kpis.headcount} />
        <StatTile label="On leave today" value={kpis.onLeaveToday} />
        <StatTile label="Pending approvals" value={kpis.pending} tone={kpis.pending > 0 ? "warning" : "neutral"} />
        <StatTile label="Stuck pending" value={kpis.stuckPending} tone={kpis.stuckPending > 0 ? "danger" : "success"} hint="Leave already started" />
        <StatTile
          label="Short-notice annual"
          value={kpis.shortNoticeShare === null ? "—" : `${kpis.shortNoticeShare}%`}
          hint={`${org.notice.annualRequests} annual requests in ${year}`}
        />
        <StatTile label="No-pay days" value={formatDays(kpis.noPayDaysYtd)} hint={`Year to date, ${year}`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <StackedMonthly
            title="Approved leave by month"
            description={`Days by type, ${year}. Paid days by leave type plus no-pay days; months are by first day of leave.`}
            data={org.monthly}
          />
        </Card>
        <Card>
          <p className="mb-3 text-base font-semibold">Requests by status</p>
          <SegmentedBar title="Requests by status" segments={STATUS_SEGMENTS(org.statusCounts)} />
          <div className="mt-6 border-t border-border pt-4">
            <p className="mb-2 text-base font-semibold">Annual notice rule</p>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Annual requests</dt><dd className="tabular-nums">{org.notice.annualRequests}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Short notice</dt><dd className="tabular-nums">{org.notice.shortNotice}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Overrides used</dt><dd className="tabular-nums">{org.notice.overridden}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-muted">Short-notice annual leave needs an HR manager or GM override before it can be approved.</p>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <StackedMonthly
            title="No-pay days per month"
            description="Days beyond a balance, recorded as no-pay when a request is approved."
            data={org.monthly}
            series={[LEAVE_SERIES[3]!]}
          />
        </Card>
        <Card>
          <HorizontalBars
            title={`Headcount by ${org.groupKind}`}
            unit="people"
            series={[{ key: "headcount", label: "Employees", color: "var(--c-annual)" }]}
            data={org.groups.map((g) => ({ name: g.name, headcount: g.headcount }))}
            emptyText="Upload the company structure to see headcount."
          />
        </Card>
      </div>

      <div className="mt-4">
        <Card>
          <HorizontalBars
            title={`Average days left by ${org.groupKind}`}
            description="Mean remaining balance per employee for each leave type."
            series={LEAVE_SERIES.slice(0, 3)}
            data={org.groups.map((g) => ({ name: g.name, annual: g.avgAnnual, casual: g.avgCasual, medical: g.avgMedical }))}
            emptyText="No balances to show yet."
          />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Pending with approvers" description="Where decisions are waiting right now.">
          {org.aging.length === 0 ? (
            <p className="text-sm text-muted">Nothing is waiting on anyone.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {org.aging.map((a) => (
                <li key={a.approver} className="flex items-center justify-between gap-2 py-2">
                  <span>{a.approver}</span>
                  <span className="flex items-center gap-2">
                    <span className="tabular-nums font-semibold">{a.count}</span>
                    {a.oldestDays >= 3 ? <Badge tone="warning">oldest {a.oldestDays}d</Badge> : <span className="text-xs text-muted">oldest {a.oldestDays}d</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Highest leave taken" description={`Paid days taken in ${year}.`}>
          <MiniTable
            head={["Employee", "Taken", "Left"]}
            rows={org.topUtilisation.map((r) => [
              <span key="n"><span className="font-medium">{r.name}</span><span className="block text-xs text-muted">{r.department ?? r.empNo}</span></span>,
              formatDays(r.takenTotal),
              formatDays(r.remaining),
            ])}
          />
        </Card>
        <Card title="Lowest annual balance" description="Who is closest to running out." actions={<Link href="/admin/balances" className="text-sm text-primary underline">All balances</Link>}>
          <MiniTable
            head={["Employee", "Annual left"]}
            rows={org.lowestBalances.map((r) => [
              <span key="n"><span className="font-medium">{r.name}</span><span className="block text-xs text-muted">{r.department ?? r.empNo}</span></span>,
              formatDays(r.annual),
            ])}
          />
        </Card>
      </div>
      <p className="mt-3 text-xs text-muted">
        Imported opening balances hold only year-to-date totals, not dates, so monthly charts reflect requests made in this system. Balance, headcount and
        no-pay figures are complete from day one.
      </p>
    </section>
  );
}

function MiniTable({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (rows.length === 0) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead>
        <tr className="text-xs text-muted">
          {head.map((h, i) => (
            <th key={h} scope="col" className={`pb-1 font-medium ${i > 0 ? "text-right" : ""}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-border">
            {r.map((c, j) => (
              <td key={j} className={`py-2 ${j > 0 ? "text-right tabular-nums" : ""}`}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// Team (managers)
// ---------------------------------------------------------------------------

function TeamView({ team }: { team: TeamSection }) {
  const maxCount = Math.max(0, ...team.strip.map((d) => d.count));
  return (
    <section aria-labelledby="team-h">
      <SectionTitle sub={`${team.memberCount} people report to you, directly or through your managers.`}>
        <span id="team-h">My team</span>
      </SectionTitle>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Team members" value={team.memberCount} />
        <StatTile label="On leave today" value={team.onLeaveToday.length} hint={team.onLeaveToday.map((l) => l.name).slice(0, 3).join(", ") || undefined} />
        <StatTile label="Waiting for a decision" value={team.pendingItems.length} tone={team.pendingItems.length ? "warning" : "neutral"} hint={<Link href="/approvals" className="underline">Open approvals</Link>} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3" title="Team calendar" description="People on approved leave each day.">
          <HeatStrip days={team.strip} max={maxCount} monthLabel={team.stripMonthLabel} />
        </Card>
        <Card className="lg:col-span-2" title="Away this week">
          {team.onLeaveToday.length + team.onLeaveWeek.length === 0 ? (
            <p className="text-sm text-muted">Nobody on leave in the next 7 days.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {[...team.onLeaveToday, ...team.onLeaveWeek].map((l) => (
                <li key={l.ref} className="flex items-start justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{l.name}</span>
                    <span className="block text-xs text-muted">
                      <LeaveDot type={l.leaveType} />
                      {LEAVE_LABEL[l.leaveType]} · {formatDateRange(l.fromDate, l.toDate)}
                    </span>
                  </span>
                  {team.onLeaveToday.includes(l) ? <Badge tone="primary">Today</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <HorizontalBars
            title="Team leave taken"
            description="Paid days approved this year."
            unit="days"
            series={[{ key: "days", label: "Days", color: "var(--c-annual)" }]}
            data={team.byType.map((t) => ({ name: t.label, days: t.days }))}
          />
        </Card>
        <Card title="Pending in your team" description="Oldest first.">
          {team.pendingItems.length === 0 ? (
            <p className="text-sm text-muted">No pending requests.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {team.pendingItems.map((p) => (
                <li key={p.ref} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-xs text-muted">
                      {LEAVE_LABEL[p.leaveType]} · {formatDays(p.days)}d · from {formatDate(p.fromDate)}
                    </span>
                  </span>
                  <Badge tone={p.ageDays >= 3 ? "warning" : "neutral"}>{p.ageDays}d</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Running low" description="Team members with 2 or fewer annual days left.">
          <MiniTable
            head={["Employee", "Annual", "Casual", "Medical"]}
            rows={team.lowBalances.map((b) => [
              <span key="n"><span className="font-medium">{b.name}</span><span className="block text-xs text-muted">{b.empNo}</span></span>,
              formatDays(b.annual),
              formatDays(b.casual),
              formatDays(b.medical),
            ])}
          />
        </Card>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Own leave (everyone)
// ---------------------------------------------------------------------------

function OwnView({ own, year, heading }: { own: OwnSection; year: number; heading: string | null }) {
  const colors = { annual: "var(--c-annual)", casual: "var(--c-casual)", medical: "var(--c-medical)" } as const;
  const annual = own.balances.lines.find((l) => l.leaveType === "annual");
  return (
    <section aria-labelledby="own-h">
      {heading ? <SectionTitle><span id="own-h">{heading}</span></SectionTitle> : <h2 id="own-h" className="sr-only">My leave</h2>}
      {annual && annual.carryForward > 0 ? (
        <div className="mb-4">
          <Alert tone="warning">
            {formatDays(annual.carryForward)} annual day(s) carried forward from last year must be used before 31 March {year}.
          </Alert>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-3">
        {own.balances.lines.map((l) => {
          const total = l.entitlement + l.carryForward + l.adjustments;
          return (
            <Card key={l.leaveType}>
              <Ring
                value={Math.max(l.remaining, 0)}
                total={total}
                color={colors[l.leaveType]}
                label={`${LEAVE_LABEL[l.leaveType]} leave`}
                sub={`of ${formatDays(total)} days · ${formatDays(l.taken)} taken${l.pending ? ` · ${formatDays(l.pending)} pending` : ""}`}
              />
            </Card>
          );
        })}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <StackedMonthly title="My leave by month" description={`Approved days, ${year}.`} data={own.monthly} />
        </Card>
        <Card title="My requests">
          <SegmentedBar title="My requests by status" segments={STATUS_SEGMENTS(own.statusCounts)} />
          {own.balances.noPayTaken > 0 ? (
            <p className="mt-4 text-sm text-muted">
              <LeaveDot type="no_pay" />
              {formatDays(own.balances.noPayTaken)} no-pay day(s) this year.
            </p>
          ) : null}
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Coming up" description="Your approved leave in the next six months.">
          {own.upcoming.length === 0 ? (
            <EmptyState title="No upcoming leave">Approved requests that start soon will show here.</EmptyState>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {own.upcoming.map((u) => (
                <li key={u.ref} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    <LeaveDot type={u.leaveType} />
                    {LEAVE_LABEL[u.leaveType]} · {formatDateRange(u.fromDate, u.toDate)}
                  </span>
                  <span className="tabular-nums text-muted">{formatDays(u.days)}d</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent decisions" actions={<Link href="/requests" className="text-sm text-primary underline">All requests</Link>}>
          {own.recentDecisions.length === 0 ? (
            <p className="text-sm text-muted">No decisions yet.</p>
          ) : (
            <TableWrap>
              <table className={tableClass}>
                <tbody>
                  {own.recentDecisions.map((d) => (
                    <tr key={d.ref}>
                      <td className={tdClass}>
                        <span className="font-mono text-xs">{d.ref}</span>
                        <span className="block text-xs text-muted">{formatDateRange(d.fromDate, d.toDate)}</span>
                      </td>
                      <td className={tdClass}>
                        <StatusBadge status={d.status} />
                        {d.comment ? <span className="mt-1 block max-w-48 text-xs text-muted">“{d.comment}”</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>
      {own.pendingMine > 0 ? (
        <p className="mt-3 text-sm text-muted">
          You have {own.pendingMine} request{own.pendingMine === 1 ? "" : "s"} waiting for approval. <Link href="/requests" className="underline">View</Link>
        </p>
      ) : null}
    </section>
  );
}

export type { DashboardData };
void thClass;
