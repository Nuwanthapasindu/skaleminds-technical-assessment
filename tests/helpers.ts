import { readFileSync } from "node:fs";
import path from "node:path";
import { createPrismaClient, type PrismaClient } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { applyStructure, previewStructure } from "../src/lib/structure-import/service";
import type { IssuedCredential } from "../src/lib/structure-import/apply";

export const WORKBOOK = path.resolve(__dirname, "../docs/Leave Balances 2026.xlsx");
export const TODAY = "2026-12-07"; // a Monday

/**
 * Integration tests wipe tables. They must NEVER run against the hosted
 * database, so only a loopback URL in TEST_DATABASE_URL is accepted.
 */
export function testClient(): PrismaClient {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Set TEST_DATABASE_URL to a throwaway local Postgres (see CLAUDE.md).");
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(`Refusing to run integration tests against non-local host ${host}`);
  }
  return createPrismaClient(url, 5);
}

export async function resetDatabase(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE employees, departments, teams, holidays, leave_requests, ledger, approval_steps,
              email_outbox, import_batches, credentials, sessions, login_attempts, audit_log
     RESTART IDENTITY CASCADE`,
  );
}

/** The bootstrap state: just the HR manager with a login. */
export async function seedBootstrapHr(db: PrismaClient) {
  return db.employee.create({
    data: {
      empNo: "EMP1002",
      name: "Ruwan Jayasinghe",
      designation: "HR Manager",
      joinDate: new Date("2000-01-01T00:00:00Z"),
      accessRole: "hr_manager",
      credentials: { create: { passwordHash: await hashPassword("Bootstrap-HR-pass-2026"), mustChangePassword: true } },
    },
  });
}

/** Upload and apply the real workbook as HR. */
export async function importWorkbook(db: PrismaClient, hrId: number) {
  const bytes = new Uint8Array(readFileSync(WORKBOOK));
  const actor = { id: hrId, accessRole: "hr_manager" };
  const preview = await previewStructure(actor, "Leave Balances 2026.xlsx", bytes, TODAY, db);
  if (!preview.ok || !preview.canApply || preview.batchId === null) {
    throw new Error(`preview failed: ${JSON.stringify(preview.ok ? preview.report.errors : preview)}`);
  }
  const applied = await applyStructure(actor, preview.batchId, TODAY, db);
  if (!applied.ok) throw new Error(applied.error);
  return { preview, applied, credentials: applied.credentials as IssuedCredential[] };
}

export async function byName(db: PrismaClient, name: string) {
  return db.employee.findFirstOrThrow({ where: { name } });
}

export const asActor = (e: { id: number; accessRole: string }) => ({
  id: e.id,
  accessRole: e.accessRole as "employee" | "gm" | "hr_manager",
  active: true,
});
