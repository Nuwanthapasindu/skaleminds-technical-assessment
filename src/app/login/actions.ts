"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { attemptLogin } from "@/lib/auth/login";
import { getClientIp, getUserAgent, setSessionCookie } from "@/lib/auth/cookie";

export interface LoginState {
  error?: string;
}

const schema = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
});

const GENERIC = "Invalid credentials, or too many attempts. Try again later.";

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: GENERIC };

  const result = await attemptLogin(getDb(), {
    identifier: parsed.data.identifier,
    password: parsed.data.password,
    ip: await getClientIp(),
    userAgent: await getUserAgent(),
  });
  if (!result.ok) return { error: GENERIC };

  await setSessionCookie(result.token, result.maxAgeSeconds);
  redirect(result.mustChangePassword ? "/account/password" : "/dashboard");
}
