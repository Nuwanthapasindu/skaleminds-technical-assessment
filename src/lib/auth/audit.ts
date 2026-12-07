import { getDb, Prisma, type Db } from "@/lib/db";

export interface AuditEntry {
  actorId?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  /** Ids, counts and flags only. Never passwords, tokens or free-text PII. */
  detail?: Record<string, unknown>;
  ip?: string | null;
}

/** Write inside the caller's transaction so the audit row commits with the change. */
export async function writeAudit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId === undefined || entry.targetId === null ? null : String(entry.targetId),
      detail: (entry.detail ?? {}) as Prisma.InputJsonValue,
      ip: entry.ip ?? null,
    },
  });
}

/** For events outside a transaction (e.g. failed logins). Never throws. */
export async function auditSafe(entry: AuditEntry, db: Db = getDb()): Promise<void> {
  try {
    await writeAudit(db, entry);
  } catch (err) {
    console.error("audit write failed", entry.action, err instanceof Error ? err.message : err);
  }
}
