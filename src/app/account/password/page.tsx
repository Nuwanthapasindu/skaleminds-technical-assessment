import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/dal";
import { Alert, Skeleton } from "@/components/ui";
import { PasswordForm } from "./password-form";
import { logoutAction } from "./actions";

export const metadata: Metadata = { title: "Change password" };

async function Body() {
  const user = await requireUser({ allowMustChangePassword: true });
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Signed in as <span className="font-medium text-foreground">{user.name}</span> ({user.empNo}).
      </p>
      {user.mustChangePassword ? (
        <div className="mb-4">
          <Alert tone="warning">
            You are using a temporary password. Choose your own to continue. All other sessions are signed out when you
            change it.
          </Alert>
        </div>
      ) : null}
      <PasswordForm />
      <form action={logoutAction} className="mt-4 text-center">
        <button type="submit" className="text-sm text-muted underline underline-offset-2 hover:text-foreground">
          Sign out
        </button>
      </form>
    </>
  );
}

export default function PasswordPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-4 text-center text-2xl font-semibold tracking-tight">Change password</h1>
        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <Suspense fallback={<Skeleton className="h-64" />}>
            <Body />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
