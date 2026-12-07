import { NextResponse, type NextRequest } from "next/server";

/**
 * Proxy (formerly middleware). One job: an OPTIMISTIC gate. No session cookie ->
 * /login. The cookie is NOT trusted here; every page, Server Action and route
 * handler re-validates the session against the database through
 * src/lib/auth/dal.ts.
 *
 * The Content-Security-Policy is set in next.config.ts, not here: a per-request
 * nonce cannot be applied to the statically prerendered shell that Cache
 * Components produces (see "Content Security Policy" in CLAUDE.md).
 */

const isProd = process.env.NODE_ENV === "production";
const SESSION_COOKIE = isProd ? "__Host-sid" : "leave_sid";
const PUBLIC_PATHS = new Set(["/login"]);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!PUBLIC_PATHS.has(pathname) && !request.cookies.has(SESSION_COOKIE)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
