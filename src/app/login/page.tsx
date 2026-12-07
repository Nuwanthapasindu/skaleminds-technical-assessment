import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/dal";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

async function RedirectIfSignedIn() {
  const user = await getCurrentUser();
  if (user) redirect(user.mustChangePassword ? "/account/password" : "/dashboard");
  return null;
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid size-12 place-items-center rounded-xl bg-primary text-lg font-bold text-primary-fg">
            ABC
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">ABC Leave</h1>
          <p className="mt-1 text-sm text-muted">Sign in with your company account.</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <LoginForm />
        </div>
        <p className="mt-4 text-center text-xs text-muted">
          Internal system. Access is logged. Forgotten your password? Ask the HR manager to reset it.
        </p>
      </div>
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>
    </main>
  );
}
