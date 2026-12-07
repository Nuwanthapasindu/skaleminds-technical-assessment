import { createHash } from "node:crypto";
import { getDb, withTx, Prisma, type PrismaClient } from "@/lib/db";
import { writeAudit } from "@/lib/auth/audit";
import { applyPlan, prepareCredentials, type ApplyResult } from "./apply";
import { parseWorkbook } from "./parse";
import type { DbContext, ImportPlan, ImportReport } from "./types";
import { UploadRejected } from "./zip-guard";
import { validateWorkbook } from "./validate";

export interface HrActor {
  id: number;
  accessRole: string;
  ip?: string | null;
}

type Outcome<T> = ({ ok: true } & T) | { ok: false; error: string };

const NOT_ALLOWED = "Only the HR manager can upload the company structure.";
/** A preview must be confirmed within this window. */
const PREVIEW_TTL_MS = 30 * 60_000;

async function loadDbContext(db: Pick<PrismaClient, "employee" | "department" | "team">): Promise<DbContext> {
  const [employees, departments, teams] = await Promise.all([
    db.employee.findMany({ select: { id: true, empNo: true, name: true, email: true, accessRole: true } }),
    db.department.findMany({ select: { name: true } }),
    db.team.findMany({ select: { name: true, department: { select: { name: true } } } }),
  ]);
  return {
    employees,
    departments: departments.map((d) => d.name),
    teams: teams.map((t) => ({ department: t.department.name, team: t.name })),
  };
}

/** Step 1: parse and validate; stores the dry run, writes nothing else. */
export async function previewStructure(
  actor: HrActor,
  filename: string,
  bytes: Uint8Array,
  today: string,
  client: PrismaClient = getDb(),
): Promise<Outcome<{ batchId: number | null; report: ImportReport; canApply: boolean }>> {
  if (actor.accessRole !== "hr_manager") return { ok: false, error: NOT_ALLOWED };

  let parsed;
  try {
    parsed = await parseWorkbook(bytes);
  } catch (err) {
    if (err instanceof UploadRejected || err instanceof Error) return { ok: false, error: err.message };
    throw err;
  }

  const ctx = await loadDbContext(client);
  const { report, plan } = validateWorkbook(parsed, ctx, today);
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const batch = await withTx(async (tx) => {
    const created = await tx.importBatch.create({
      data: {
        uploadedBy: actor.id,
        filename: filename.replace(/[^\w .()-]/g, "_").slice(0, 120),
        sha256,
        status: "previewed",
        summary: { counts: report.counts, errors: report.errors.length, warnings: report.warnings.length } as Prisma.InputJsonValue,
        payload: plan ? (plan as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      },
      select: { id: true },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "structure.preview",
      targetType: "import_batch",
      targetId: created.id,
      ip: actor.ip,
      detail: { sha256, errors: report.errors.length, employees: report.counts.employees },
    });
    return created;
  }, client);

  return { ok: true, batchId: plan ? batch.id : null, report, canApply: plan !== null };
}

/** Step 2: apply the stored plan in one transaction. Returns one-time credentials. */
export async function applyStructure(
  actor: HrActor,
  batchId: number,
  today: string,
  client: PrismaClient = getDb(),
): Promise<Outcome<ApplyResult>> {
  if (actor.accessRole !== "hr_manager") return { ok: false, error: NOT_ALLOWED };

  const batch = await client.importBatch.findUnique({ where: { id: batchId } });
  // Someone else's (or a stale) batch looks exactly like a missing one.
  if (!batch || batch.uploadedBy !== actor.id || batch.status !== "previewed" || !batch.payload) {
    return { ok: false, error: "That upload was not found or has already been used. Upload the file again." };
  }
  if (Date.now() - batch.createdAt.getTime() > PREVIEW_TTL_MS) {
    return { ok: false, error: "That preview has expired. Upload the file again." };
  }
  const plan = batch.payload as unknown as ImportPlan;

  // The database may have changed since the preview; validate again.
  const ctx = await loadDbContext(client);
  const recheck = validateWorkbook(
    { asOf: plan.asOf, employees: plan.employees, teams: plan.teams, hasOpening: plan.hasOpening, errors: [], warnings: [] },
    ctx,
    today,
  );
  if (!recheck.plan) {
    return { ok: false, error: `The data no longer validates: ${recheck.report.errors[0]?.message ?? "unknown problem"}` };
  }

  const withLogin = new Set(
    (
      await client.employee.findMany({
        where: { empNo: { in: plan.employees.map((e) => e.empNo) }, credentials: { isNot: null } },
        select: { empNo: true },
      })
    ).map((e) => e.empNo),
  );
  const credentials = await prepareCredentials(plan, withLogin);

  const result = await withTx(async (tx) => {
    // Claim the batch first so a double click cannot apply twice.
    const claimed = await tx.importBatch.updateMany({
      where: { id: batchId, status: "previewed", uploadedBy: actor.id },
      data: { status: "applied", appliedAt: new Date(), payload: Prisma.DbNull },
    });
    if (claimed.count !== 1) throw new Error("ALREADY_USED");
    const applied = await applyPlan(tx, plan, actor.id, credentials);
    await tx.importBatch.update({
      where: { id: batchId },
      data: { summary: { counts: applied.counts, accountsIssued: applied.counts.accounts } as Prisma.InputJsonValue },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "structure.apply",
      targetType: "import_batch",
      targetId: batchId,
      ip: actor.ip,
      detail: { ...applied.counts, sha256: batch.sha256 },
    });
    return applied;
  }, client).catch((err: unknown) => {
    if (err instanceof Error && err.message === "ALREADY_USED") return null;
    throw err;
  });

  if (!result) return { ok: false, error: "That upload has already been used." };
  return { ok: true, ...result };
}

export async function discardStructure(actor: HrActor, batchId: number, client: PrismaClient = getDb()): Promise<Outcome<object>> {
  if (actor.accessRole !== "hr_manager") return { ok: false, error: NOT_ALLOWED };
  await client.importBatch.updateMany({
    where: { id: batchId, uploadedBy: actor.id, status: "previewed" },
    data: { status: "discarded", payload: Prisma.DbNull },
  });
  return { ok: true };
}
