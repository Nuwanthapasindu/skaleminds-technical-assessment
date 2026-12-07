"use client";

import { useState, useTransition } from "react";
import { resetPasswordAction, setActiveAction, setEmailAction } from "../actions";
import { toCsv } from "@/lib/csv";
import { Alert, Button, Input } from "@/components/ui";

export function EmailEditor({ employeeId, email, label }: { employeeId: number; email: string | null; label: string }) {
  const [value, setValue] = useState(email ?? "");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dirty = value.trim().toLowerCase() !== (email ?? "").toLowerCase();
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const res = await setEmailAction(employeeId, value);
          setMsg(res.ok ? { tone: "ok", text: "Saved" } : { tone: "err", text: res.error });
        });
      }}
    >
      <Input
        type="email"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={254}
        placeholder="name@company.lk"
        aria-label={`Email for ${label}`}
        className="h-8 w-56 text-xs"
      />
      {dirty ? (
        <Button type="submit" tone="secondary" className="px-2.5 py-1 text-xs" disabled={pending}>
          Save
        </Button>
      ) : null}
      {msg ? <span className={msg.tone === "ok" ? "text-xs text-success" : "text-xs text-danger"}>{msg.text}</span> : null}
    </form>
  );
}

export function RowActions({
  employeeId,
  empNo,
  name,
  active,
  canReset,
}: {
  employeeId: number;
  empNo: string;
  name: string;
  active: boolean;
  canReset: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ tempPassword: string } | null>(null);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {canReset && active ? (
          <Button
            tone="secondary"
            className="px-2.5 py-1 text-xs"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`Reset the password for ${name}? Their sessions will end.`)) return;
              setError(null);
              start(async () => {
                const res = await resetPasswordAction(employeeId);
                if (res.ok) setIssued({ tempPassword: res.tempPassword });
                else setError(res.error);
              });
            }}
          >
            Reset password
          </Button>
        ) : null}
        <Button
          tone={active ? "ghost" : "secondary"}
          className="px-2.5 py-1 text-xs"
          disabled={pending}
          onClick={() => {
            if (active && !window.confirm(`Deactivate ${name}? They will be signed out and cannot sign in.`)) return;
            setError(null);
            start(async () => {
              const res = await setActiveAction(employeeId, !active);
              if (!res.ok) setError(res.error);
            });
          }}
        >
          {active ? "Deactivate" : "Reactivate"}
        </Button>
      </div>
      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      {issued ? (
        <Alert tone="warning">
          <p className="text-xs">
            Temporary password for {empNo} (shown once): <code className="select-all rounded bg-surface px-1 font-mono text-sm">{issued.tempPassword}</code>
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              tone="secondary"
              className="px-2 py-1 text-xs"
              onClick={() => {
                const blob = new Blob([toCsv([["Emp No", "Name", "Temporary password"], [empNo, name, issued.tempPassword]])], { type: "text/csv" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${empNo}-temporary-password.csv`;
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Download
            </Button>
            <Button tone="ghost" className="px-2 py-1 text-xs" onClick={() => setIssued(null)}>
              Hide
            </Button>
          </div>
        </Alert>
      ) : null}
    </div>
  );
}
