import type { ReactNode } from "react";
import { cx } from "./ui";

/** Small server-rendered dashboard pieces: stat tiles, rings, segmented bars, heat strip. */

export function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "neutral" | "warning" | "danger" | "success";
}) {
  const ring = { neutral: "", warning: "border-l-4 border-l-warning", danger: "border-l-4 border-l-danger", success: "border-l-4 border-l-success" }[tone];
  return (
    <div className={cx("rounded-xl border border-border bg-surface p-4 shadow-sm", ring)}>
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/** Donut: the filled arc is the share remaining; the track is a lighter step of the same hue. */
export function Ring({
  value,
  total,
  color,
  label,
  sub,
}: {
  value: number;
  total: number;
  color: string;
  label: string;
  sub: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
  const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return (
    <div className="flex items-center gap-4">
      <div
        className="relative grid size-24 shrink-0 place-items-center rounded-full"
        style={{ background: `conic-gradient(${color} ${pct * 3.6}deg, color-mix(in srgb, ${color} 16%, var(--surface)) 0)` }}
        role="img"
        aria-label={`${label}: ${shown} of ${total} days remaining`}
      >
        <div className="grid size-[4.5rem] place-items-center rounded-full bg-surface text-center">
          <span className="text-xl font-semibold leading-none tabular-nums">{shown}</span>
        </div>
      </div>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />
          {label}
        </p>
        <p className="text-xs text-muted">{sub}</p>
      </div>
    </div>
  );
}

export interface Segment {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** One whole split into parts: thin (8px), fully rounded, no text inside; the legend carries names and counts. */
export function SegmentedBar({ segments, title }: { segments: Segment[]; title: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  return (
    <div>
      <div
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-surface-2"
        role="img"
        aria-label={`${title}: ${segments.map((s) => `${s.label} ${s.value}`).join(", ")}`}
      >
        {segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <div key={s.key} style={{ width: `${(s.value / (total || 1)) * 100}%`, background: s.color }} title={`${s.label}: ${s.value}`} />
          ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {segments.map((s) => (
          <li key={s.key} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-muted">
              <span className="inline-block size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </span>
            <span className="font-semibold tabular-nums">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface StripDay {
  date: string;
  day: number;
  weekday: number;
  nonWorking: boolean;
  count: number;
  names: string[];
}

/** Month heat strip: people on leave per day, one blue ramp; weekends and holidays are hatched grey. */
export function HeatStrip({ days, max, monthLabel }: { days: StripDay[]; max: number; monthLabel: string }) {
  const top = Math.max(max, 1);
  const first = days[0]?.weekday ?? 1;
  const offset = (first + 6) % 7; // Monday first
  const level = (n: number) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / top) * 4)));
  const ramp = ["transparent", "#cce3fd", "#84b9f3", "#338ced", "#1757ac"];
  return (
    <div>
      <p className="mb-2 text-sm text-muted">{monthLabel}</p>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px]" role="list" aria-label={`Team leave per day, ${monthLabel}`}>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="text-muted" aria-hidden="true">
            {d}
          </span>
        ))}
        {Array.from({ length: offset }).map((_, i) => (
          <span key={`o${i}`} aria-hidden="true" />
        ))}
        {days.map((d) => {
          const l = level(d.count);
          const tip = d.nonWorking ? `${d.date}: non-working day` : `${d.date}: ${d.count} on leave${d.names.length ? ` (${d.names.slice(0, 6).join(", ")}${d.names.length > 6 ? "…" : ""})` : ""}`;
          return (
            <div
              key={d.date}
              role="listitem"
              tabIndex={0}
              title={tip}
              aria-label={tip}
              className="grid h-9 place-items-center rounded-md border border-border text-xs focus-visible:outline-2"
              style={{
                background: d.nonWorking
                  ? "repeating-linear-gradient(135deg, var(--surface-2), var(--surface-2) 3px, var(--surface) 3px, var(--surface) 6px)"
                  : ramp[l],
                color: l >= 3 && !d.nonWorking ? "#fff" : "var(--foreground)",
              }}
            >
              {d.nonWorking ? <span className="text-muted">{d.day}</span> : <span>{d.day}{d.count ? <sup className="ml-0.5 font-semibold">{d.count}</sup> : null}</span>}
            </div>
          );
        })}
      </div>
      <p className="mt-2 flex items-center gap-2 text-xs text-muted">
        Fewer
        {ramp.slice(1).map((c) => (
          <span key={c} className="inline-block size-3 rounded-sm border border-border" style={{ background: c }} aria-hidden="true" />
        ))}
        More people on leave
      </p>
    </div>
  );
}
