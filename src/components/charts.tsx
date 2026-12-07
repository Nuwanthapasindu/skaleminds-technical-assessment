"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ReactNode } from "react";

/**
 * Charts follow the data-viz spec: thin bars (<= 24px) with a 4px rounded
 * data-end, a 2px surface gap between touching marks, hairline recessive grid,
 * text in text tokens (never the series colour), a legend whenever there are
 * two or more series, a hover tooltip, and a table view for every chart.
 */

import { LEAVE_SERIES, type Series } from "./chart-series";

const AXIS = { fill: "var(--muted)", fontSize: 12 };
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Legend2({ series }: { series: Series[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

interface TipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ dataKey?: unknown; value?: unknown; name?: unknown }>;
  label?: unknown;
}

function ChartTooltip({ active, payload, label, series, unit }: TipProps & { series: Series[]; unit: string }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => (typeof p.value === "number" && p.value !== 0) || payload.length === 1);
  const total = payload.reduce((a, p) => a + (typeof p.value === "number" ? p.value : 0), 0);
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-muted">{String(label)}</p>
      <ul className="space-y-0.5">
        {(rows.length ? rows : payload).map((p) => {
          const s = series.find((x) => x.key === p.dataKey);
          return (
            <li key={String(p.dataKey)} className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-3" style={{ background: s?.color ?? "var(--muted)" }} aria-hidden="true" />
              <span className="font-semibold tabular-nums text-foreground">
                {fmt(Number(p.value))} {unit}
              </span>
              <span className="text-muted">{s?.label ?? String(p.name)}</span>
            </li>
          );
        })}
      </ul>
      {payload.length > 1 ? <p className="mt-1 border-t border-border pt-1 text-muted">Total {fmt(total)} {unit}</p> : null}
    </div>
  );
}

function TableView({ caption, columns, rows }: { caption: string; columns: string[]; rows: Array<Array<string | number>> }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted hover:text-foreground">View data as a table</summary>
      <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-surface-2 text-muted">
            <tr>
              {columns.map((c) => (
                <th key={c} scope="col" className="px-3 py-1.5 font-semibold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                {r.map((c, j) => (
                  <td key={j} className="px-3 py-1 tabular-nums">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ChartFrame({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <figure>
      <figcaption className="mb-3">
        <p className="text-base font-semibold">{title}</p>
        {description ? <p className="text-sm text-muted">{description}</p> : null}
      </figcaption>
      {children}
    </figure>
  );
}

/** Months along the bottom, series stacked. Rounded cap only on the top segment of each stack. */
export function StackedMonthly({
  data,
  series = LEAVE_SERIES,
  title,
  description,
  unit = "days",
}: {
  data: Array<{ label: string } & Record<string, number | string>>;
  series?: Series[];
  title: string;
  description?: string;
  unit?: string;
}) {
  const empty = data.every((d) => series.every((s) => !Number(d[s.key])));
  return (
    <ChartFrame title={title} description={description}>
      {series.length > 1 ? <Legend2 series={series} /> : null}
      {empty ? (
        <p className="grid h-48 place-items-center rounded-lg border border-dashed border-border text-sm text-muted">
          No approved leave recorded for this period yet.
        </p>
      ) : (
        <div className="h-64 w-full" role="img" aria-label={`${title}. Open the table below for the exact values.`}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 256 }}>
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }} barCategoryGap="30%">
              <CartesianGrid vertical={false} stroke="var(--c-grid)" strokeWidth={1} />
              <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} />
              <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
                content={(p) => <ChartTooltip {...p} series={series} unit={unit} />}
              />
              {series.map((s, i) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  stackId="a"
                  fill={s.color}
                  stroke="var(--surface)"
                  strokeWidth={2}
                  maxBarSize={24}
                  radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <TableView
        caption={title}
        columns={["Month", ...series.map((s) => s.label)]}
        rows={data.map((d) => [d.label, ...series.map((s) => Number(d[s.key]) || 0)])}
      />
    </ChartFrame>
  );
}

/** Horizontal bars, one row per category, one or more series side by side. */
export function HorizontalBars({
  data,
  series,
  title,
  description,
  unit = "days",
  emptyText = "Nothing to show yet.",
}: {
  data: Array<{ name: string } & Record<string, number | string>>;
  series: Series[];
  title: string;
  description?: string;
  unit?: string;
  emptyText?: string;
}) {
  const rowHeight = series.length > 1 ? 18 * series.length + 14 : 32;
  const height = Math.max(120, data.length * rowHeight + 24);
  return (
    <ChartFrame title={title} description={description}>
      {series.length > 1 ? <Legend2 series={series} /> : null}
      {data.length === 0 ? (
        <p className="grid h-32 place-items-center rounded-lg border border-dashed border-border text-sm text-muted">{emptyText}</p>
      ) : (
        <div className="w-full" style={{ height }} role="img" aria-label={`${title}. Open the table below for the exact values.`}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height }}>
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 28, bottom: 0, left: 4 }} barCategoryGap="28%" barGap={2}>
              <CartesianGrid horizontal={false} stroke="var(--c-grid)" strokeWidth={1} />
              <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="name" tick={AXIS} axisLine={false} tickLine={false} width={118} interval={0} />
              <Tooltip
                cursor={{ fill: "var(--surface-2)", opacity: 0.6 }}
                content={(p) => <ChartTooltip {...p} series={series} unit={unit} />}
              />
              {series.map((s) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  fill={s.color}
                  maxBarSize={series.length > 1 ? 10 : 18}
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                  label={series.length === 1 ? { position: "right", fill: "var(--foreground)", fontSize: 12, formatter: (v: unknown) => fmt(Number(v)) } : undefined}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <TableView
        caption={title}
        columns={["", ...series.map((s) => s.label)]}
        rows={data.map((d) => [d.name, ...series.map((s) => Number(d[s.key]) || 0)])}
      />
    </ChartFrame>
  );
}

