/**
 * Environment access with fail-fast checks. Secrets only ever come from the
 * environment (never from the repository).
 */

export const isProduction = process.env.NODE_ENV === "production";

const PLACEHOLDER = /change-me/i;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  if (isProduction && PLACEHOLDER.test(value)) {
    throw new Error(`${name} still holds the .env.example placeholder; set a real value`);
  }
  return value;
}

export const APP_TIMEZONE = process.env.APP_TIMEZONE ?? "Asia/Colombo";

/** Trust X-Forwarded-For only when explicitly running behind a reverse proxy. */
export const TRUST_PROXY = process.env.TRUST_PROXY === "1";

/** Today as YYYY-MM-DD in the company timezone (the core never reads the clock). */
export function todayInCompanyTz(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });
}
