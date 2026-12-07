"use client";

import { useState, useTransition } from "react";
import { adjustBalanceAction } from "../../actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui";

export function AdjustForm({ employees, year }: { employees: Array<{ id: number; label: string }>; year: number }) {
  const [employeeId, setEmployeeId] = useState("");
  const [leaveType, setLeaveType] = useState("annual");
  const [days, setDays] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const res = await adjustBalanceAction({ employeeId: Number(employeeId), year, leaveType, days: Number(days), note });
          if (res.ok) {
            setMsg({ ok: true, text: "Adjustment recorded." });
            setDays("");
            setNote("");
          } else setMsg({ ok: false, text: res.error });
        });
      }}
    >
      <Field label="Employee">
        <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>
          <option value="">Choose…</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Leave type">
        <Select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
          <option value="annual">Annual</option>
          <option value="casual">Casual</option>
          <option value="medical">Medical</option>
        </Select>
      </Field>
      <Field label="Days (+ adds, − removes)">
        <Input type="number" step="0.5" min={-60} max={60} value={days} onChange={(e) => setDays(e.target.value)} required />
      </Field>
      <Field label="Reason (audited)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} minLength={3} maxLength={300} required />
      </Field>
      <div className="flex items-end">
        <Button type="submit" disabled={pending} className="w-full">
          Record adjustment
        </Button>
      </div>
      {msg ? (
        <div className="sm:col-span-2 lg:col-span-5">
          <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>
        </div>
      ) : null}
    </form>
  );
}
