"use client";

import { useState, useTransition } from "react";
import { addHolidayAction, deleteHolidayAction } from "../actions";
import { Alert, Button, Field, Input } from "@/components/ui";

export function AddHoliday() {
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await addHolidayAction({ date, name });
          if (res.ok) {
            setDate("");
            setName("");
          } else setError(res.error);
        });
      }}
    >
      <Field label="Date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </Field>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required placeholder="Poya day" />
      </Field>
      <Button type="submit" disabled={pending}>
        Add holiday
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </form>
  );
}

export function DeleteHoliday({ date, name }: { date: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      tone="ghost"
      className="px-2 py-1 text-xs"
      disabled={pending}
      aria-label={`Delete ${name}`}
      onClick={() => {
        if (window.confirm(`Delete ${name} (${date})?`)) start(async () => void (await deleteHolidayAction(date)));
      }}
    >
      Delete
    </Button>
  );
}
