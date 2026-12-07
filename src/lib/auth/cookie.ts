import "server-only";
import { cookies, headers } from "next/headers";
import { isProduction, TRUST_PROXY } from "@/lib/env";

// `__Host-` requires Secure, Path=/ and no Domain, which locks the cookie to
// this exact origin. Browsers refuse Secure cookies over plain http, so local
// development uses a plain name.
export const SESSION_COOKIE = isProduction ? "__Host-sid" : "leave_sid";

export async function setSessionCookie(token: string, maxAgeSeconds: number): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function readSessionCookie(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** Client address, trusting X-Forwarded-For only when run behind a known proxy. */
export async function getClientIp(): Promise<string> {
  if (!TRUST_PROXY) return "local";
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first && first.length <= 64 ? first : (h.get("x-real-ip") ?? "unknown");
}

export async function getUserAgent(): Promise<string | null> {
  return (await headers()).get("user-agent");
}
