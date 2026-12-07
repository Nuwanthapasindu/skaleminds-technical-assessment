import { z } from "zod";
import { getDb, Prisma, toDate, withTx, type Db, type PrismaClient } from "@/lib/db";
import { writeAudit } from "@/lib/auth/audit";
import {
  CoreError,
  approveStep as coreApprove,
  balance as coreBalance,
  cancelRequest as coreCancel,
  canAct,
  isValidDate,
  rejectStep as coreReject,
  splitPaidAndNoPay,
  validateSubmission,
  type ActorRef,
  type LeaveType,
  type Person,
  type RequestState,
  type RequestStatus,
  type StepState,
} from "@/lib/leave-core";
import {
  findOverlap,
  loadHolidays,
  loadLedger,
  loadPeople,
  loadPerson,
  loadSettings,
} from "@/lib/queries";

/**
 * Leave workflow services. They take the acting user explicitly, re-check
 * every permission themselves, and run each write path in one transaction.
 * Server Actions (and tests) are thin wrappers around these.
 */

export interface Actor extends ActorRef {
  id: number;
  accessRole: Person["accessRole"];
  ip?: string | null;
}

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const NOT_FOUND = "That request was not found.";

class ServiceError extends Error {}

function fail(message: string): never {
  throw new ServiceError(message);
}

type Tx = Prisma.TransactionClient;

async function run<T>(fn: (tx: Tx) => Promise<T>, client?: PrismaClient): Promise<Outcome<T extends object ? T : object>> {
  try {
    const value = await withTx(fn, client);
    return { ok: true, ...(value as object) } as Outcome<T extends object ? T : object>;
  } catch (err) {
    if (err instanceof ServiceError || err instanceof CoreError) return { ok: false, error: err.message };
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .refine(isValidDate, "Use a valid date");

export const submitSchema = z.object({
  leaveType: z.string().min(1).max(20),
  fromDate: dateString,
  toDate: dateString,
  halfDay: z.boolean().default(false),
  reason: z
    .string()
    .trim()
    .max(500, "Keep the reason under 500 characters")
    .optional()
    .transform((v) => (v ? v : null)),
});
export type SubmitInput = z.input<typeof submitSchema>;

const commentSchema = z
  .string()
  .trim()
  .max(500, "Keep the comment under 500 characters")
  .optional()
  .transform((v) => (v ? v : null));

// ---------------------------------------------------------------------------
// Preview (no writes)
// ---------------------------------------------------------------------------

export interface PreviewResult {
  requestedDays: number;
  shortNotice: boolean;
  proofRequired: boolean;
  paidDays: number;
  noPayDays: number;
  available: number;
  approvers: string[];
  overlap: string | null;
}

export async function previewRequest(
  actor: Actor,
  rawInput: unknown,
  today: string,
  pool: Db = getDb(),
): Promise<Outcome<{ preview: PreviewResult }>> {
  const parsed = submitSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" };
  const input = parsed.data;

  const [requester, people, holidays, settings] = await Promise.all([
    loadPerson(actor.id, pool),
    loadPeople(pool),
    loadHolidays(pool),
    loadSettings(pool),
  ]);
  if (!requester) return { ok: false, error: "Your account was not found." };

  try {
    const result = validateSubmission({
      requester,
      leaveType: input.leaveType,
      fromDate: input.fromDate,
      toDate: input.toDate,
      halfDay: input.halfDay,
      submitDate: today,
      holidays,
      people,
      settings,
    });
    const ledger = await loadLedger(actor.id, result.year, pool);
    const available = coreBalance(requester, result.leaveType, result.year, input.fromDate, ledger);
    const split = splitPaidAndNoPay(result.requestedDays, available);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const overlap = await findOverlap(actor.id, input.fromDate, input.toDate, pool);
    return {
      ok: true,
      preview: {
        requestedDays: result.requestedDays,
        shortNotice: result.shortNotice,
        proofRequired: result.proofRequired,
        paidDays: split.paidDays,
        noPayDays: split.noPayDays,
        available,
        approvers: result.steps.map((s) => names.get(s.approverId) ?? "Unknown"),
        overlap: overlap ? overlap.ref : null,
      },
    };
  } catch (err) {
    if (err instanceof CoreError) return { ok: false, error: err.message };
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Submit
// ---------------------------------------------------------------------------

async function outbox(tx: Tx, employeeId: number, subject: string, body: string) {
  await tx.emailOutbox.create({ data: { employeeId, subject, body } });
}

export async function submitRequest(
  actor: Actor,
  rawInput: unknown,
  today: string,
  pool?: PrismaClient,
): Promise<Outcome<{ ref: string; requestId: number }>> {
  const parsed = submitSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" };
  const input = parsed.data;

  return run(async (tx) => {
    // Serialise a person's submissions so the overlap check cannot race.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM employees WHERE id = ${actor.id} FOR UPDATE`);
    const [requester, people, holidays, settings] = await Promise.all([
      loadPerson(actor.id, tx),
      loadPeople(tx),
      loadHolidays(tx),
      loadSettings(tx),
    ]);
    if (!requester) fail("Your account was not found.");

    const result = validateSubmission({
      requester,
      leaveType: input.leaveType,
      fromDate: input.fromDate,
      toDate: input.toDate,
      halfDay: input.halfDay,
      submitDate: today,
      holidays,
      people,
      settings,
    });

    const overlap = await findOverlap(actor.id, input.fromDate, input.toDate, tx);
    if (overlap) {
      fail(`These dates overlap request ${overlap.ref} (${overlap.fromDate} to ${overlap.toDate}).`);
    }

    const seq = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT nextval('leave_ref_seq')::int AS n`);
    const ref = `LR-${input.fromDate.slice(0, 4)}-${String(seq[0]?.n ?? 0).padStart(4, "0")}`;

    const created = await tx.leaveRequest.create({
      data: {
        ref,
        employeeId: actor.id,
        leaveType: result.leaveType,
        fromDate: toDate(input.fromDate),
        toDate: toDate(input.toDate),
        halfDay: input.halfDay,
        requestedDays: result.requestedDays,
        reason: input.reason,
        shortNotice: result.shortNotice,
        proofRequired: result.proofRequired,
        steps: { create: result.steps.map((st) => ({ stepNo: st.stepNo, approverId: st.approverId })) },
      },
      select: { id: true },
    });
    const requestId = created.id;

    const firstApprover = result.steps[0]!.approverId;
    await outbox(
      tx,
      firstApprover,
      `Leave request ${ref} is waiting for your approval`,
      `${requester.name} (${requester.empNo}) requested ${result.requestedDays} day(s) of ${result.leaveType} leave, ${input.fromDate} to ${input.toDate}.`,
    );
    await writeAudit(tx, {
      actorId: actor.id,
      action: "request.submit",
      targetType: "leave_request",
      targetId: requestId,
      ip: actor.ip,
      detail: { ref, leaveType: result.leaveType, days: result.requestedDays, shortNotice: result.shortNotice },
    });
    return { ref, requestId };
  }, pool);
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

interface LockedRequest {
  id: number;
  ref: string;
  employee_id: number;
  leave_type: RequestState["leaveType"];
  status: RequestStatus;
  current_step: number;
  short_notice: boolean;
  requested_days: number;
  override_by: number | null;
  from_date: string;
  proof_required: boolean;
}

async function lockRequest(tx: Tx, requestId: number): Promise<LockedRequest | null> {
  // FOR UPDATE: two simultaneous clicks cannot decide the same step twice.
  const rows = await tx.$queryRaw<LockedRequest[]>(Prisma.sql`
    SELECT id, ref, employee_id, leave_type, status, current_step, short_notice,
           requested_days::float8 AS requested_days, override_by,
           to_char(from_date, 'YYYY-MM-DD') AS from_date, proof_required
      FROM leave_requests WHERE id = ${requestId} FOR UPDATE`);
  return rows[0] ?? null;
}

const toState = (r: LockedRequest): RequestState => ({
  employeeId: r.employee_id,
  leaveType: r.leave_type,
  status: r.status,
  currentStep: r.current_step,
  shortNotice: r.short_notice,
  requestedDays: r.requested_days,
  overrideBy: r.override_by,
});

async function loadSteps(tx: Tx, requestId: number): Promise<StepState[]> {
  const rows = await tx.approvalStep.findMany({ where: { requestId }, orderBy: { stepNo: "asc" } });
  return rows.map((r) => ({
    stepNo: r.stepNo,
    approverId: r.approverId,
    decision: r.decision as StepState["decision"],
    override: r.override,
  }));
}

/** 404-style gate: only people connected to the request learn it exists. */
function assertInvolved(actor: Actor, request: LockedRequest, steps: StepState[]): void {
  const involved =
    actor.id === request.employee_id ||
    actor.accessRole === "hr_manager" ||
    steps.some((s) => s.approverId === actor.id);
  if (!involved) fail(NOT_FOUND);
}

export async function approveRequestStep(
  actor: Actor,
  requestId: number,
  rawOptions: { comment?: string; override?: boolean },
  pool?: PrismaClient,
): Promise<Outcome<{ status: RequestStatus }>> {
  const comment = commentSchema.safeParse(rawOptions.comment);
  if (!comment.success) return { ok: false, error: comment.error.issues[0]?.message ?? "Invalid comment" };
  const override = rawOptions.override === true;

  return run(async (tx) => {
    const request = await lockRequest(tx, requestId);
    if (!request) fail(NOT_FOUND);
    const steps = await loadSteps(tx, requestId);
    assertInvolved(actor, request, steps);

    const requester = await loadPerson(request.employee_id, tx);
    if (!requester) fail(NOT_FOUND);
    const year = Number(request.from_date.slice(0, 4));
    const ledger = await loadLedger(request.employee_id, year, tx);
    const availableBalance = coreBalance(requester, request.leave_type, year, request.from_date, ledger);

    const state = toState(request);
    const result = coreApprove(state, steps, actor, { override, availableBalance });
    const su = result.stepUpdate!;

    const now = new Date();
    await tx.approvalStep.updateMany({
      where: { requestId, stepNo: su.stepNo, decision: "pending" },
      data: {
        decision: "approved",
        actedById: su.actedBy,
        onBehalf: su.onBehalf,
        override: su.override,
        comment: comment.data,
        decidedAt: now,
      },
    });

    await tx.leaveRequest.update({
      where: { id: requestId },
      data: {
        status: result.status,
        currentStep: result.currentStep,
        overrideById: result.overrideBy,
        ...(su.override ? { overrideAt: now } : {}),
        paidDays: result.final?.paidDays ?? null,
        noPayDays: result.final?.noPayDays ?? null,
        ...(result.status === "approved" ? { decidedAt: now } : {}),
      },
    });

    if (result.final) {
      for (const row of result.final.ledger) {
        await tx.ledgerEntry.create({
          data: {
            employeeId: request.employee_id,
            year,
            leaveType: row.leaveType,
            kind: "taken",
            days: row.days,
            source: "system",
            requestId,
            note: `Approved ${request.ref}`,
            createdById: actor.id,
          },
        });
      }
      await outbox(
        tx,
        request.employee_id,
        `Leave request ${request.ref} was approved`,
        `Your ${request.leave_type} leave request ${request.ref} was approved` +
          (result.final.noPayDays > 0 ? `, with ${result.final.noPayDays} day(s) recorded as no-pay.` : "."),
      );
    } else {
      const next = steps.find((s) => s.stepNo === result.currentStep);
      if (next) {
        await outbox(
          tx,
          next.approverId,
          `Leave request ${request.ref} is waiting for your approval`,
          `${requester.name} (${requester.empNo}) has a leave request awaiting your decision.`,
        );
      }
    }

    await writeAudit(tx, {
      actorId: actor.id,
      action: su.override ? "request.approve_override" : su.onBehalf ? "request.approve_on_behalf" : "request.approve",
      targetType: "leave_request",
      targetId: requestId,
      ip: actor.ip,
      detail: { ref: request.ref, step: su.stepNo, final: Boolean(result.final), override: su.override, onBehalf: su.onBehalf },
    });
    return { status: result.status };
  }, pool);
}

export async function rejectRequestStep(
  actor: Actor,
  requestId: number,
  rawOptions: { comment?: string },
  pool?: PrismaClient,
): Promise<Outcome<{ status: RequestStatus }>> {
  const comment = commentSchema.safeParse(rawOptions.comment);
  if (!comment.success) return { ok: false, error: comment.error.issues[0]?.message ?? "Invalid comment" };

  return run(async (tx) => {
    const request = await lockRequest(tx, requestId);
    if (!request) fail(NOT_FOUND);
    const steps = await loadSteps(tx, requestId);
    assertInvolved(actor, request, steps);

    const result = coreReject(toState(request), steps, actor);
    const su = result.stepUpdate!;
    const now = new Date();
    await tx.approvalStep.updateMany({
      where: { requestId, stepNo: su.stepNo, decision: "pending" },
      data: { decision: "rejected", actedById: su.actedBy, onBehalf: su.onBehalf, override: false, comment: comment.data, decidedAt: now },
    });
    await tx.leaveRequest.update({ where: { id: requestId }, data: { status: "rejected", decidedAt: now } });
    await outbox(
      tx,
      request.employee_id,
      `Leave request ${request.ref} was rejected`,
      `Your leave request ${request.ref} was rejected.` + (comment.data ? ` Comment: ${comment.data}` : ""),
    );
    await writeAudit(tx, {
      actorId: actor.id,
      action: su.onBehalf ? "request.reject_on_behalf" : "request.reject",
      targetType: "leave_request",
      targetId: requestId,
      ip: actor.ip,
      detail: { ref: request.ref, step: su.stepNo },
    });
    return { status: "rejected" as RequestStatus };
  }, pool);
}

export async function cancelLeaveRequest(
  actor: Actor,
  requestId: number,
  pool?: PrismaClient,
): Promise<Outcome<{ status: RequestStatus }>> {
  return run(async (tx) => {
    const request = await lockRequest(tx, requestId);
    // Cancelling is the requester's right only; anyone else sees "not found".
    if (!request || request.employee_id !== actor.id) fail(NOT_FOUND);
    coreCancel(toState(request), actor);
    await tx.leaveRequest.update({ where: { id: requestId }, data: { status: "cancelled", decidedAt: new Date() } });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "request.cancel",
      targetType: "leave_request",
      targetId: requestId,
      ip: actor.ip,
      detail: { ref: request.ref },
    });
    return { status: "cancelled" as RequestStatus };
  }, pool);
}

export async function markProofReceived(
  actor: Actor,
  requestId: number,
  pool?: PrismaClient,
): Promise<Outcome> {
  if (actor.accessRole !== "hr_manager") return { ok: false, error: NOT_FOUND };
  return run(async (tx) => {
    const request = await lockRequest(tx, requestId);
    if (!request || !request.proof_required) fail(NOT_FOUND);
    await tx.leaveRequest.update({ where: { id: requestId }, data: { proofReceived: true } });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "request.proof_received",
      targetType: "leave_request",
      targetId: requestId,
      ip: actor.ip,
      detail: { ref: request.ref },
    });
    return {};
  }, pool);
}

// ---------------------------------------------------------------------------
// HR: balance adjustments
// ---------------------------------------------------------------------------

export const adjustmentSchema = z.object({
  employeeId: z.number().int().positive(),
  year: z.number().int().min(2000).max(2100),
  leaveType: z.enum(["annual", "casual", "medical", "no_pay"]),
  /** Signed: positive adds days, negative removes them. */
  days: z
    .number()
    .refine((n) => n !== 0 && Math.abs(n) <= 60 && Math.round(n * 2) === n * 2, "Use half-day steps, up to 60"),
  note: z.string().trim().min(3, "Add a note explaining the adjustment").max(300),
});

export async function adjustBalance(
  actor: Actor,
  rawInput: unknown,
  pool?: PrismaClient,
): Promise<Outcome> {
  if (actor.accessRole !== "hr_manager") return { ok: false, error: "Not allowed." };
  const parsed = adjustmentSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid adjustment" };
  const a = parsed.data;
  return run(async (tx) => {
    const target = await loadPerson(a.employeeId, tx);
    if (!target) fail("Employee not found.");
    await tx.ledgerEntry.create({
      data: {
        employeeId: a.employeeId,
        year: a.year,
        leaveType: a.leaveType as LeaveType,
        kind: "adjustment",
        days: a.days,
        source: "system",
        note: a.note,
        createdById: actor.id,
      },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "balance.adjust",
      targetType: "employee",
      targetId: a.employeeId,
      ip: actor.ip,
      detail: { year: a.year, leaveType: a.leaveType, days: a.days },
    });
    return {};
  }, pool);
}

export { canAct };
