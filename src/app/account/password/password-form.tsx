"use client";

import { useActionState } from "react";
import { changePasswordAction, type PasswordState } from "./actions";
import { Alert, Button } from "@/components/ui";
import { PasswordField } from "@/components/password-field";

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
      <PasswordField label="Current password" name="current" autoComplete="current-password" required maxLength={256} />
      <PasswordField
        label="New password"
        hint="At least 12 characters. A short sentence works well."
        name="next"
        autoComplete="new-password"
        required
        minLength={12}
        maxLength={128}
      />
      <PasswordField label="Confirm new password" name="confirm" autoComplete="new-password" required minLength={12} maxLength={128} />
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
