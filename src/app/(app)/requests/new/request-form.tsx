"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewRequestAction, submitRequestAction } from "../../actions";
import type { PreviewResult } from "@/lib/workflow";
import { Alert, Button, Card, Field, Input, Select, Textarea, formatDays } from "@/components/ui";

interface Props {
  today: string;
  noticeDays: number;
  medicalProofDays: number;
}

export function RequestForm({ today, noticeDays, medicalProofDays }: Props) {
  const router = useRouter();
  const [leaveType, setLeaveType] = useState("annual");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, startSubmit] = useTransition();
  const seq = useRef(0);

  // Live preview, debounced. Stale responses are ignored.
  useEffect(() => {
    if (!fromDate || !toDate) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const res = await previewRequestAction({ leaveType, fromDate, toDate, halfDay });
      if (mine !== seq.current) return;
      if (res.ok) {
        setPreview(res.preview);
        setPreviewError(null);
      } else {
        setPreview(null);
        setPreviewError(res.error);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [leaveType, fromDate, toDate, halfDay]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    startSubmit(async () => {
      const res = await submitRequestAction({ leaveType, fromDate, toDate, halfDay, reason });
      if (res.ok) router.push("/requests");
      else setSubmitError(res.error);
    });
  }

  const canSubmit = Boolean(preview) && !previewError && !preview?.overlap && !submitting;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <form onSubmit={onSubmit} className="space-y-4 lg:col-span-3" noValidate>
        <Card title="Request details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Leave type">
              <Select value={leaveType} onChange={(e) => setLeaveType(e.target.value)} name="leaveType">
                <option value="annual">Annual</option>
                <option value="casual">Casual</option>
                <option value="medical">Medical</option>
              </Select>
            </Field>
            <div className="flex items-end">
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input
                  type="checkbox"
                  checked={halfDay}
                  onChange={(e) => {
                    setHalfDay(e.target.checked);
                    if (e.target.checked && fromDate) setToDate(fromDate);
                  }}
                  className="size-4 accent-[var(--primary)]"
                />
                Half day (single day only)
              </label>
            </div>
            <Field label="From">
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  if (halfDay || !toDate || toDate < e.target.value) setToDate(e.target.value);
                }}
                required
              />
            </Field>
            <Field label="To">
              <Input type="date" value={toDate} min={fromDate || undefined} disabled={halfDay} onChange={(e) => setToDate(e.target.value)} required />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Reason (optional)" hint="Up to 500 characters.">
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </Field>
          </div>
        </Card>
        {submitError ? <Alert tone="danger">{submitError}</Alert> : null}
        <div className="flex gap-3">
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? "Submitting…" : "Submit request"}
          </Button>
        </div>
      </form>

      <div className="space-y-4 lg:col-span-2" aria-live="polite">
        <Card title="Preview">
          {!fromDate || !toDate ? (
            <p className="text-sm text-muted">Pick your dates to see working days, your balance and who will approve.</p>
          ) : previewError ? (
            <Alert tone="danger">{previewError}</Alert>
          ) : preview ? (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-2 gap-y-1.5">
                <dt className="text-muted">Working days</dt>
                <dd className="text-right font-medium tabular-nums">{formatDays(preview.requestedDays)}</dd>
                <dt className="text-muted">Balance available</dt>
                <dd className="text-right tabular-nums">{formatDays(Math.max(preview.available, 0))}</dd>
                <dt className="text-muted">Paid</dt>
                <dd className="text-right tabular-nums">{formatDays(preview.paidDays)}</dd>
                <dt className="text-muted">No-pay</dt>
                <dd className="text-right tabular-nums">{formatDays(preview.noPayDays)}</dd>
              </dl>
              <div>
                <p className="text-muted">Approval route</p>
                <ol className="mt-1 list-decimal pl-5">
                  {preview.approvers.map((name, i) => (
                    <li key={`${name}-${i}`}>{name}</li>
                  ))}
                </ol>
              </div>
              {preview.overlap ? <Alert tone="danger">These dates overlap your request {preview.overlap}.</Alert> : null}
              {preview.noPayDays > 0 ? <Alert tone="warning">Days beyond your balance are recorded as no-pay leave.</Alert> : null}
              {preview.shortNotice ? (
                <Alert tone="warning">
                  Annual leave needs {noticeDays} working days&apos; notice. This request needs an override by the HR manager or GM.
                </Alert>
              ) : null}
              {preview.proofRequired ? (
                <Alert tone="neutral">
                  A medical request of more than {medicalProofDays} days needs proof. HR will mark it received.
                </Alert>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted">Checking…</p>
          )}
        </Card>
        <p className="text-xs text-muted">Today is {today}. Weekends and public holidays are not counted.</p>
      </div>
    </div>
  );
}
