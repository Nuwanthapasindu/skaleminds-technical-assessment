import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../src/lib/db";
import { createPrismaClient } from "../src/lib/db";
import { attemptLogin } from "../src/lib/auth/login";
import { revokeSession, validateSession } from "../src/lib/auth/session-store";
import { applyStructure, previewStructure } from "../src/lib/structure-import/service";
import { getBalanceSummary, loadPerson, getRequestForUser, listApprovalsFor, listRequestHistory } from "../src/lib/queries";
import { loadDashboard } from "../src/lib/dashboard";
import {
  adjustBalance,
  approveRequestStep,
  cancelLeaveRequest,
  markProofReceived,
  rejectRequestStep,
  submitRequest,
} from "../src/lib/workflow";
import { resetPassword, setEmployeeActive } from "../src/lib/admin";
import {
  TODAY,
  asActor,
  byName,
  importWorkbook,
  WORKBOOK,
  resetDatabase,
  seedBootstrapHr,
  testClient,
} from "./helpers";

// Every suite below builds on the real workbook, which is not committed.
const hasWorkbook = existsSync(WORKBOOK);

let db: PrismaClient;
let hrId: number;
let creds: Map<string, string>; // empNo -> temp password

beforeAll(async () => {
  db = testClient();
  await resetDatabase(db);
  const hr = await seedBootstrapHr(db);
  hrId = hr.id;
});
afterAll(async () => {
  await db.$disconnect();
});

describe.skipIf(!hasWorkbook)("structure upload (real workbook)", () => {
  it("only the HR manager can upload", async () => {
    const emp = { id: 999, accessRole: "gm" };
    const r = await previewStructure(emp, "x.xlsx", new Uint8Array([1, 2, 3]), TODAY, db);
    expect(r.ok).toBe(false);
  });

  it("imports 130 employees, 8 departments, 13 teams and issues 129 logins", async () => {
    const { preview, applied, credentials } = await importWorkbook(db, hrId);
    expect(preview.report.reconciliation?.differences).toEqual([]);
    expect(applied.counts).toMatchObject({ employees: 130, departments: 8, teams: 13, accounts: 129 });
    expect(await db.employee.count()).toBe(130);
    expect(await db.department.count()).toBe(8);
    expect(await db.team.count()).toBe(13);
    expect(await db.credential.count()).toBe(130);
    creds = new Map(credentials.map((c) => [c.empNo, c.tempPassword]));
    // The bootstrap HR is matched by emp no, not duplicated, and keeps its login.
    expect(creds.has("EMP1002")).toBe(false);
    const gm = await byName(db, "Lalith Senaratne");
    expect(gm.accessRole).toBe("gm");
    expect(gm.reportingManagerId).toBeNull();
    const hr = await byName(db, "Ruwan Jayasinghe");
    expect(hr.id).toBe(hrId);
    expect(hr.reportingManagerId).toBe(gm.id);
    expect(hr.accessRole).toBe("hr_manager");
  });

  it("reproduces the workbook balances from the ledger (EMP1001 annual 2.5, casual 1, medical 6)", async () => {
    const gm = await byName(db, "Lalith Senaratne");
    const summary = await getBalanceSummary((await loadPerson(gm.id, db))!, 2026, TODAY, db);
    const get = (t: string) => summary.lines.find((l) => l.leaveType === t)!.remaining;
    expect(get("annual")).toBe(2.5);
    expect(get("casual")).toBe(1);
    expect(get("medical")).toBe(6);
  });

  it("stores team managers and reporting lines from the Departments sheet", async () => {
    const warehouse = await db.team.findFirstOrThrow({ where: { name: "Warehouse" }, include: { manager: true } });
    expect(warehouse.manager?.name).toBe("Sunil Dharmapala");
    const sunil = await byName(db, "Sunil Dharmapala");
    expect((await db.employee.findUniqueOrThrow({ where: { id: sunil.reportingManagerId! } })).name).toBe("Nadeesha Silva");
  });

  it("is idempotent: a second upload adds no accounts and no duplicate opening balances", async () => {
    const before = await db.ledgerEntry.count();
    const { applied } = await importWorkbook(db, hrId);
    expect(applied.counts.accounts).toBe(0);
    expect(applied.credentials).toEqual([]);
    expect(await db.employee.count()).toBe(130);
    expect(await db.ledgerEntry.count()).toBe(before);
  });

  it("a used or someone else's batch cannot be applied", async () => {
    const used = await db.importBatch.findFirstOrThrow({ where: { status: "applied" } });
    const again = await applyStructure({ id: hrId, accessRole: "hr_manager" }, used.id, TODAY, db);
    expect(again.ok).toBe(false);
    const gm = await byName(db, "Lalith Senaratne");
    const other = await applyStructure({ id: gm.id, accessRole: "gm" }, used.id, TODAY, db);
    expect(other.ok).toBe(false);
  });

  it("keeps system-made ledger rows when the workbook is re-imported", async () => {
    const e = await byName(db, "Prabath Rathnayake");
    await db.ledgerEntry.create({ data: { employeeId: e.id, year: 2026, leaveType: "casual", kind: "taken", days: 1, source: "system", note: "test" } });
    await importWorkbook(db, hrId);
    expect(await db.ledgerEntry.count({ where: { employeeId: e.id, source: "system", note: "test" } })).toBe(1);
    await db.ledgerEntry.deleteMany({ where: { employeeId: e.id, source: "system", note: "test" } });
  });
});

describe.skipIf(!hasWorkbook)("authentication", () => {
  const ip = "10.0.0.1";

  it("signs in with a temporary password and forces a change", async () => {
    const r = await attemptLogin(db, { identifier: "emp1050", password: creds.get("EMP1050")!, ip });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mustChangePassword).toBe(true);
    const user = await validateSession(db, r.token);
    expect(user).toMatchObject({ empNo: "EMP1050", accessRole: "employee", mustChangePassword: true });
  });

  it("gives one generic failure for unknown users and wrong passwords", async () => {
    const unknown = await attemptLogin(db, { identifier: "nobody@x.lk", password: "whatever-whatever", ip: "10.0.0.2" });
    const wrong = await attemptLogin(db, { identifier: "EMP1051", password: "wrong-password-123", ip: "10.0.0.3" });
    expect(unknown).toEqual({ ok: false });
    expect(wrong).toEqual({ ok: false });
  });

  it("locks the account after 5 bad passwords, even for the right one", async () => {
    for (let i = 0; i < 5; i++) {
      await attemptLogin(db, { identifier: "EMP1052", password: `bad-password-${i}-xx`, ip: `10.1.0.${i}` });
    }
    const right = await attemptLogin(db, { identifier: "EMP1052", password: creds.get("EMP1052")!, ip: "10.1.0.99" });
    expect(right.ok).toBe(false);
    const row = await db.credential.findFirstOrThrow({ where: { employee: { empNo: "EMP1052" } } });
    expect(row.lockedUntil && row.lockedUntil.getTime() > Date.now()).toBe(true);
    expect(await db.auditLog.count({ where: { action: "login.lockout" } })).toBeGreaterThan(0);
  });

  it("revoked, idle-expired and deactivated sessions are rejected", async () => {
    const login = async (empNo: string) => {
      const r = await attemptLogin(db, { identifier: empNo, password: creds.get(empNo)!, ip: `10.2.0.${empNo.slice(-2)}` });
      if (!r.ok) throw new Error("login failed");
      return r.token;
    };
    const t1 = await login("EMP1053");
    expect(await validateSession(db, t1)).not.toBeNull();
    await revokeSession(db, t1);
    expect(await validateSession(db, t1)).toBeNull();

    const t2 = await login("EMP1054");
    await db.session.updateMany({ where: { employee: { empNo: "EMP1054" } }, data: { idleExpiresAt: new Date(Date.now() - 1000) } });
    expect(await validateSession(db, t2)).toBeNull();

    const t3 = await login("EMP1055");
    const emp = await byName(db, (await db.employee.findFirstOrThrow({ where: { empNo: "EMP1055" } })).name);
    const off = await setEmployeeActive({ id: hrId, accessRole: "hr_manager" }, emp.id, false, db);
    expect(off.ok).toBe(true);
    expect(await validateSession(db, t3)).toBeNull();
    expect((await attemptLogin(db, { identifier: "EMP1055", password: creds.get("EMP1055")!, ip: "10.2.9.9" })).ok).toBe(false);
    await setEmployeeActive({ id: hrId, accessRole: "hr_manager" }, emp.id, true, db);
  });

  it("only HR resets passwords, which ends sessions and forces a change", async () => {
    const e = await db.employee.findFirstOrThrow({ where: { empNo: "EMP1056" } });
    expect((await resetPassword({ id: e.id, accessRole: "employee" }, e.id, db)).ok).toBe(false);
    const login = await attemptLogin(db, { identifier: "EMP1056", password: creds.get("EMP1056")!, ip: "10.3.0.1" });
    expect(login.ok).toBe(true);
    const reset = await resetPassword({ id: hrId, accessRole: "hr_manager" }, e.id, db);
    expect(reset.ok).toBe(true);
    if (!login.ok || !reset.ok) return;
    expect(await validateSession(db, login.token)).toBeNull();
    const relog = await attemptLogin(db, { identifier: "EMP1056", password: reset.tempPassword, ip: "10.3.0.2" });
    expect(relog.ok && relog.mustChangePassword).toBe(true);
  });
});

describe.skipIf(!hasWorkbook)("leave workflow and authorization", () => {
  let prabath: Awaited<ReturnType<typeof byName>>;
  let chamika: typeof prabath;
  let ruwan: typeof prabath;
  let lalith: typeof prabath;
  let sunil: typeof prabath;

  beforeAll(async () => {
    [prabath, chamika, ruwan, lalith, sunil] = await Promise.all(
      ["Prabath Rathnayake", "Chamika Ranaweera", "Ruwan Jayasinghe", "Lalith Senaratne", "Sunil Dharmapala"].map((n) => byName(db, n)),
    );
  });

  const submit = (who: typeof prabath, input: Record<string, unknown>) => submitRequest(asActor(who), input, TODAY, db);
  const ledgerTaken = async (id: number, type: string) =>
    Number((await db.ledgerEntry.aggregate({ where: { employeeId: id, year: 2026, leaveType: type, kind: "taken" }, _sum: { days: true } }))._sum.days ?? 0);

  it("routes to the reporting manager; strangers and the requester cannot decide", async () => {
    const r = await submit(prabath, { leaveType: "casual", fromDate: "2026-12-10", toDate: "2026-12-10", halfDay: false });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const step = await db.approvalStep.findFirstOrThrow({ where: { requestId: r.requestId, stepNo: 1 } });
    expect(step.approverId).toBe(chamika.id);

    // A stranger learns nothing: same answer as a missing request.
    const stranger = await approveRequestStep(asActor(sunil), r.requestId, {}, db);
    expect(stranger).toEqual({ ok: false, error: "That request was not found." });
    expect((await approveRequestStep(asActor(prabath), r.requestId, {}, db)).ok).toBe(false);
    expect((await rejectRequestStep(asActor(sunil), r.requestId, {}, db)).ok).toBe(false);
    expect(await db.leaveRequest.findUniqueOrThrow({ where: { id: r.requestId } })).toMatchObject({ status: "pending" });

    const before = await ledgerTaken(prabath.id, "casual");
    const ok = await approveRequestStep(asActor(chamika), r.requestId, { comment: "Enjoy" }, db);
    expect(ok).toMatchObject({ ok: true, status: "approved" });
    expect(await ledgerTaken(prabath.id, "casual")).toBe(before + 1);

    // Decided requests cannot be approved again, rejected, or cancelled.
    expect((await approveRequestStep(asActor(chamika), r.requestId, {}, db)).ok).toBe(false);
    expect((await rejectRequestStep(asActor(chamika), r.requestId, {}, db)).ok).toBe(false);
    expect((await cancelLeaveRequest(asActor(prabath), r.requestId, db)).ok).toBe(false);
    expect(await ledgerTaken(prabath.id, "casual")).toBe(before + 1);
  });

  it("two simultaneous approvals deduct the balance once", async () => {
    const r = await submit(prabath, { leaveType: "medical", fromDate: "2026-12-11", toDate: "2026-12-11", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    // Paid or no-pay depending on the balance; either way exactly one day is recorded.
    const total = async () => (await ledgerTaken(prabath.id, "medical")) + (await ledgerTaken(prabath.id, "no_pay"));
    const before = await total();
    const [a, b] = await Promise.all([
      approveRequestStep(asActor(chamika), r.requestId, {}, db),
      approveRequestStep(asActor(chamika), r.requestId, {}, db),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await total()).toBe(before + 1);
    expect(await db.ledgerEntry.count({ where: { requestId: r.requestId, kind: "taken" } })).toBe(1);
  });

  it("splits days beyond the balance into no-pay at final approval", async () => {
    // Prabath's casual balance: take it down, then request more than is left.
    const summary = await getBalanceSummary((await loadPerson(prabath.id, db))!, 2026, TODAY, db);
    const left = summary.lines.find((l) => l.leaveType === "casual")!.remaining;
    await adjustBalance(asActor(ruwan), { employeeId: prabath.id, year: 2026, leaveType: "casual", days: -(left - 0.5), note: "test: leave 0.5 casual" }, db);
    const r = await submit(prabath, { leaveType: "casual", fromDate: "2026-12-14", toDate: "2026-12-15", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    const noPayBefore = await ledgerTaken(prabath.id, "no_pay");
    expect((await approveRequestStep(asActor(chamika), r.requestId, {}, db)).ok).toBe(true);
    const req = await db.leaveRequest.findUniqueOrThrow({ where: { id: r.requestId } });
    expect(Number(req.paidDays)).toBe(0.5);
    expect(Number(req.noPayDays)).toBe(1.5);
    expect(await ledgerTaken(prabath.id, "no_pay")).toBe(noPayBefore + 1.5);
  });

  it("short-notice annual leave needs the HR/GM override and routes through HR", async () => {
    const r = await submit(prabath, { leaveType: "annual", fromDate: TODAY, toDate: TODAY, halfDay: false });
    if (!r.ok) throw new Error(r.error);
    const steps = await db.approvalStep.findMany({ where: { requestId: r.requestId }, orderBy: { stepNo: "asc" } });
    expect(steps.map((s) => s.approverId)).toEqual([chamika.id, ruwan.id]);

    // The regular manager cannot override.
    const bad = await approveRequestStep(asActor(chamika), r.requestId, { override: true }, db);
    expect(bad.ok).toBe(false);
    expect((await approveRequestStep(asActor(chamika), r.requestId, {}, db)).ok).toBe(true);
    // HR must tick override on the last step.
    const noOverride = await approveRequestStep(asActor(ruwan), r.requestId, {}, db);
    expect(noOverride.ok).toBe(false);
    expect(noOverride.ok ? "" : noOverride.error).toMatch(/override/i);
    expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: r.requestId } })).status).toBe("pending");
    const done = await approveRequestStep(asActor(ruwan), r.requestId, { override: true }, db);
    expect(done).toMatchObject({ ok: true, status: "approved" });
    const final = await db.leaveRequest.findUniqueOrThrow({ where: { id: r.requestId } });
    expect(final.overrideById).toBe(ruwan.id);
  });

  it("a request over 5 working days adds the HR manager as second approver", async () => {
    const r = await submit(prabath, { leaveType: "annual", fromDate: "2026-12-21", toDate: "2026-12-29", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    const req = await db.leaveRequest.findUniqueOrThrow({ where: { id: r.requestId }, include: { steps: { orderBy: { stepNo: "asc" } } } });
    expect(Number(req.requestedDays)).toBe(7);
    expect(req.steps.map((s) => s.approverId)).toEqual([chamika.id, ruwan.id]);
    await cancelLeaveRequest(asActor(prabath), r.requestId, db);
  });

  it("HR can decide for an absent approver and it is recorded as on-behalf", async () => {
    const r = await submit(prabath, { leaveType: "casual", fromDate: "2027-01-12", toDate: "2027-01-12", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    expect((await approveRequestStep(asActor(ruwan), r.requestId, {}, db)).ok).toBe(true);
    const step = await db.approvalStep.findFirstOrThrow({ where: { requestId: r.requestId, stepNo: 1 } });
    expect(step).toMatchObject({ onBehalf: true, actedById: ruwan.id, approverId: chamika.id });
    // The GM has no such power.
    const r2 = await submit(prabath, { leaveType: "casual", fromDate: "2027-01-13", toDate: "2027-01-13", halfDay: false });
    if (!r2.ok) throw new Error(r2.error);
    expect((await approveRequestStep(asActor(lalith), r2.requestId, {}, db)).ok).toBe(false);
  });

  it("rejects overlapping dates, no-pay requests, and bad input", async () => {
    const ok = await submit(prabath, { leaveType: "casual", fromDate: "2027-02-02", toDate: "2027-02-02", halfDay: false });
    expect(ok.ok).toBe(true);
    expect((await submit(prabath, { leaveType: "annual", fromDate: "2027-02-02", toDate: "2027-02-03", halfDay: false })).ok).toBe(false);
    expect((await submit(prabath, { leaveType: "no_pay", fromDate: "2027-03-02", toDate: "2027-03-02", halfDay: false })).ok).toBe(false);
    expect((await submit(prabath, { leaveType: "annual", fromDate: "2027-13-40", toDate: "2027-03-02" })).ok).toBe(false);
    expect((await submit(prabath, { leaveType: "casual", fromDate: "2027-03-02", toDate: "2027-03-02", reason: "x".repeat(501) })).ok).toBe(false);
  });

  it("a stranger cannot cancel someone else's request; only HR marks proof", async () => {
    const r = await submit(prabath, { leaveType: "medical", fromDate: "2027-03-09", toDate: "2027-03-11", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    expect((await cancelLeaveRequest(asActor(sunil), r.requestId, db)).ok).toBe(false);
    expect((await cancelLeaveRequest(asActor(chamika), r.requestId, db)).ok).toBe(false);
    expect((await markProofReceived(asActor(chamika), r.requestId, db)).ok).toBe(false);
    expect((await markProofReceived(asActor(ruwan), r.requestId, db)).ok).toBe(true);
    expect((await cancelLeaveRequest(asActor(prabath), r.requestId, db)).ok).toBe(true);
  });

  it("only HR adjusts balances", async () => {
    const input = { employeeId: prabath.id, year: 2026, leaveType: "annual", days: 1, note: "test adjustment" };
    expect((await adjustBalance(asActor(chamika), input, db)).ok).toBe(false);
    expect((await adjustBalance(asActor(lalith), input, db)).ok).toBe(false);
    expect((await adjustBalance(asActor(ruwan), input, db)).ok).toBe(true);
    expect((await adjustBalance(asActor(ruwan), { ...input, note: "" }, db)).ok).toBe(false);
  });

  it("history is organisation-wide for HR and GM, own reporting line for managers, empty for employees", async () => {
    const viewer = (e: typeof prabath, isManager: boolean) => ({ ...asActor(e), isManager });
    const total = await db.leaveRequest.count();
    const sum = (c: Record<string, number>) => Object.values(c).reduce((a, n) => a + n, 0);

    for (const boss of [ruwan, lalith]) {
      expect(sum((await listRequestHistory(viewer(boss, true), {}, db)).counts)).toBe(total);
    }

    const mine = await listRequestHistory(viewer(chamika, true), {}, db);
    expect(mine.rows.some((r) => r.employeeId === prabath.id && r.status === "approved")).toBe(true);
    expect(mine.rows.some((r) => r.employeeId === chamika.id)).toBe(false);
    const approved = mine.rows.find((r) => r.employeeId === prabath.id && r.steps[0]?.comment === "Enjoy");
    expect(approved?.steps[0]).toMatchObject({ decision: "approved", actedByName: chamika.name });

    const other = await listRequestHistory(viewer(sunil, true), {}, db);
    expect(other.rows.some((r) => r.employeeId === prabath.id)).toBe(false);

    const none = await listRequestHistory(viewer(prabath, false), {}, db);
    expect(none.rows).toEqual([]);
    expect(sum(none.counts)).toBe(0);

    const only = await listRequestHistory(viewer(ruwan, false), { status: "cancelled", page: 99 }, db);
    expect(only.page).toBe(only.pages);
    expect(only.rows.length).toBe(only.counts.cancelled);
    expect(only.rows.every((r) => r.status === "cancelled")).toBe(true);
  });

  it("approvals list shows only the approver's turn; HR sees others as on-behalf", async () => {
    const r = await submit(prabath, { leaveType: "casual", fromDate: "2027-04-06", toDate: "2027-04-06", halfDay: false });
    if (!r.ok) throw new Error(r.error);
    const forChamika = await listApprovalsFor(asActor(chamika), db);
    expect(forChamika.some((i) => i.id === r.requestId && !i.onBehalf)).toBe(true);
    expect((await listApprovalsFor(asActor(sunil), db)).some((i) => i.id === r.requestId)).toBe(false);
    expect((await listApprovalsFor(asActor(ruwan), db)).find((i) => i.id === r.requestId)?.onBehalf).toBe(true);
    expect((await listApprovalsFor(asActor(prabath), db)).some((i) => i.id === r.requestId)).toBe(false);
  });

  it("request visibility is limited to the requester, approvers and the reporting line", async () => {
    const r = await db.leaveRequest.findFirstOrThrow({ where: { employeeId: prabath.id } });
    expect(await getRequestForUser(r.id, prabath.id, "self", db)).not.toBeNull();
    expect(await getRequestForUser(r.id, chamika.id, "team", db)).not.toBeNull();
    expect(await getRequestForUser(r.id, sunil.id, "team", db)).toBeNull();
    expect(await getRequestForUser(r.id, sunil.id, "self", db)).toBeNull();
    expect(await getRequestForUser(r.id, ruwan.id, "org", db)).not.toBeNull();
  });
});

describe.skipIf(!hasWorkbook)("dashboard scope", () => {
  it("an employee sees only their own data", async () => {
    const e = await byName(db, "Prabath Rathnayake");
    const d = await loadDashboard({ id: e.id, name: e.name, accessRole: "employee", isManager: false }, { departmentId: 1 }, TODAY, db);
    expect(d.scope).toBe("self");
    expect(d.org).toBeNull();
    expect(d.team).toBeNull();
    expect(d.own.balances.lines).toHaveLength(3);
  });

  it("a manager's team is exactly their reporting subtree", async () => {
    const m = await byName(db, "Chamika Ranaweera");
    const d = await loadDashboard({ id: m.id, name: m.name, accessRole: "employee", isManager: true }, {}, TODAY, db);
    expect(d.scope).toBe("team");
    expect(d.org).toBeNull();
    const direct = await db.employee.count({ where: { reportingManagerId: m.id, active: true } });
    expect(d.team?.memberCount).toBe(direct);
    expect(direct).toBeGreaterThan(0);
    expect(d.team!.memberCount).toBeLessThan(130);
  });

  it("HR sees the organisation; the filter only narrows and ignores junk", async () => {
    const hr = await byName(db, "Ruwan Jayasinghe");
    const user = { id: hr.id, name: hr.name, accessRole: "hr_manager" as const, isManager: true };
    const all = await loadDashboard(user, {}, TODAY, db);
    expect(all.scope).toBe("org");
    expect(all.org?.kpis.headcount).toBe(130);
    const sales = await db.department.findFirstOrThrow({ where: { name: "Sales" } });
    const narrowed = await loadDashboard(user, { departmentId: sales.id }, TODAY, db);
    expect(narrowed.org?.kpis.headcount).toBe(await db.employee.count({ where: { departmentId: sales.id } }));
    expect(narrowed.org?.groupKind).toBe("team");
    const junk = await loadDashboard(user, { departmentId: 99999, teamId: 88888 }, TODAY, db);
    expect(junk.org?.kpis.headcount).toBe(130);
    // A team that does not belong to the chosen department is ignored, not trusted.
    const ops = await db.team.findFirstOrThrow({ where: { name: "Warehouse" } });
    const mismatch = await loadDashboard(user, { departmentId: sales.id, teamId: ops.id }, TODAY, db);
    expect(mismatch.org?.filters.teamId).toBeUndefined();
  });

  it("the GM sees the organisation too", async () => {
    const gm = await byName(db, "Lalith Senaratne");
    const d = await loadDashboard({ id: gm.id, name: gm.name, accessRole: "gm", isManager: true }, {}, TODAY, db);
    expect(d.org).not.toBeNull();
  });
});

describe.skipIf(!hasWorkbook)("database privileges (least privilege role)", () => {
  it("the app role cannot delete audit rows or change the schema, but can do normal work", async () => {
    await db.$executeRawUnsafe(`ALTER ROLE leave_app WITH LOGIN PASSWORD 'app-role-test-pw-1'`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.username = "leave_app";
    url.password = "app-role-test-pw-1";
    const app = createPrismaClient(url.toString(), 2);
    try {
      expect(await app.employee.count()).toBe(130); // allowed by its RLS policy
      await app.auditLog.create({ data: { action: "test.append" } });
      await expect(app.$executeRawUnsafe(`DELETE FROM audit_log`)).rejects.toThrow();
      await expect(app.$executeRawUnsafe(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow();
      await expect(app.$executeRawUnsafe(`DROP TABLE employees`)).rejects.toThrow();
      await expect(app.$executeRawUnsafe(`CREATE TABLE evil (id int)`)).rejects.toThrow();
    } finally {
      await app.$disconnect();
    }
  });
});
