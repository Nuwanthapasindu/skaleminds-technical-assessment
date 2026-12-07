"use client";

import { useActionState } from "react";
import { changePasswordAction, type PasswordState } from "./actions";
import { Alert, Button, Field, Input } from "@/components/ui";

export function PasswordForm() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePasswordAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.problems?.length ? (
        <Alert tone="danger">
          <ul className="list-disc pl-5">
            {state.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <Field label="Current password">
        <Input name="current" type="password" autoComplete="current-password" required maxLength={256} />
      </Field>
      <Field label="New password" hint="At least 12 characters. A short sentence works well.">
        <Input name="next" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </Field>
      <Field label="Confirm new password">
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
