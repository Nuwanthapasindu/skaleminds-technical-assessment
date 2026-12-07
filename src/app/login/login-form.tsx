"use client";

import { useActionState } from "react";
import { loginAction, type LoginState } from "./actions";
import { Alert, Button, Field, Input } from "@/components/ui";
import { PasswordField } from "@/components/password-field";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      <Field label="Email or employee number">
        <Input
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          placeholder="EMP1050 or name@company.lk"
        />
      </Field>
      <PasswordField label="Password" name="password" autoComplete="current-password" required maxLength={256} />
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
