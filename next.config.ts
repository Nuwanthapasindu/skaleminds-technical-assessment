import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// A nonce-based policy would be stricter, but Next cannot add a per-request nonce
// to the prerendered static shell that Cache Components produces, so scripts in
// that shell would be blocked. This policy keeps everything else strict: no
// foreign origins, no plugins, no framing, no base-tag or form-target hijack.
// Residual risk (inline script injection) is covered by React escaping, no
// dangerouslySetInnerHTML, and zod-validated input. Revisit with hash-based CSP
// (experimental.sri) when it is stable.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // Authenticated HR data must not be stored by shared caches or the back button.
  { key: "Cache-Control", value: "no-store" },
  ...(isProd
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    agentFeedback: true,
    serverActions: {
      // Just enough for the structure workbook upload (validated again in the action).
      bodySizeLimit: "6mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        source: "/((?!_next/static|_next/image).*)",
        headers: securityHeaders,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
