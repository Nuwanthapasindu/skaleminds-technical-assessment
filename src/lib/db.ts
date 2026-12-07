import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";

export { Prisma, PrismaClient };

/** A client or an interactive-transaction client; every data function accepts either. */
export type Db = PrismaClient | Prisma.TransactionClient;

/** Optional CA so TLS to the hosted database is fully verified (PEM text or a file path). */
function caCertificate(): string | undefined {
  const value = process.env.DATABASE_CA_CERT?.trim();
  if (!value) return undefined;
  return value.includes("BEGIN CERTIFICATE") ? value : readFileSync(value, "utf8");
}

export function createPrismaClient(connectionString: string, max = 10): PrismaClient {
  const ca = caCertificate();
  const adapter = new PrismaPg({
    connectionString,
    max,
    ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({ adapter });
}

// Reuse one client across hot reloads in development.
const globalForPrisma = globalThis as unknown as { __leavePrisma?: PrismaClient };

/** The application client. Connects as the least-privilege `leave_app` role. */
export function getDb(): PrismaClient {
  if (!globalForPrisma.__leavePrisma) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Missing required environment variable DATABASE_URL");
    globalForPrisma.__leavePrisma = createPrismaClient(url);
  }
  return globalForPrisma.__leavePrisma;
}

/** Run `fn` in one transaction. Every write path uses this. */
export function withTx<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  client: PrismaClient = getDb(),
): Promise<T> {
  return client.$transaction(fn, { maxWait: 10_000, timeout: 60_000 });
}

// ---------------------------------------------------------------------------
// Value conversion. The rules engine works with "YYYY-MM-DD" strings and plain
// numbers, never Date or Decimal.
// ---------------------------------------------------------------------------

/** DATE column (UTC midnight) -> "YYYY-MM-DD". */
export const dateStr = (d: Date): string => d.toISOString().slice(0, 10);

/** "YYYY-MM-DD" -> Date at UTC midnight, for @db.Date columns. */
export const toDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

export function num(value: Prisma.Decimal | number | null): number;
export function num(value: Prisma.Decimal | number | null | undefined): number | null;
export function num(value: Prisma.Decimal | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === "number" ? value : value.toNumber();
}

/** SQL fragment: DATE column as text, for raw queries. */
export const dateSql = (column: string) => Prisma.raw(`to_char(${column}, 'YYYY-MM-DD')`);
