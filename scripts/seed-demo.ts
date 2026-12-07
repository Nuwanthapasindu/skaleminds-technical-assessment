/**
 * DEMO DATA ONLY. Loads the company structure (8 departments, 13 teams and
 * their 13 managers, exactly as in the Departments sheet) plus 10 demo
 * employees spread across the teams, with dummy emails and a shared, well-known
 * password, a few opening balances and sample leave requests, so every role and
 * dashboard can be tried straight away.
 *
 *   npm run seed:demo               add / refresh (idempotent)
 *   npm run seed:demo -- --remove   delete the 10 demo employees and their requests
 *                                   (the company structure and managers stay)
 *
 * Managers use the real employee numbers from the workbook (EMP1001...), so a
 * later upload of the workbook updates the same people. The password is
 * deliberately well known: never run this against a database holding real
 * people. It refuses to run when NODE_ENV=production.
 */
import { createPrismaClient, withTx, type PrismaClient } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { todayInCompanyTz } from "../src/lib/env";
import { addDays, isWorkingDay } from "../src/lib/leave-core";
import { approveRequestStep, rejectRequestStep, submitRequest, type Actor } from "../src/lib/workflow";


const DEMO_PASSWORD = "Demo@Leave2026";
const EMAIL_DOMAIN = "abc-leave.test"; // reserved test TLD: never routable
const NOTE = "Demo data";

// --- The structure from the Departments sheet -------------------------------------

interface Manager {
  empNo: string;
  name: string;
  designation: string;
  department: string;
  team: string;
  reportsTo: string | null; // emp no
  location: string;
  joined: string;
}

const MANAGERS: Manager[] = [
  { empNo: "EMP1001", name: "Lalith Senaratne", designation: "General Manager", department: "Management", team: "Management", reportsTo: null, location: "Head Office", joined: "2019-09-28" },
  { empNo: "EMP1002", name: "Ruwan Jayasinghe", designation: "HR Manager", department: "HR", team: "HR", reportsTo: "EMP1001", location: "Head Office", joined: "2019-08-17" },
  { empNo: "EMP1003", name: "Dilini Perera", designation: "Finance Manager", department: "Finance", team: "Finance", reportsTo: "EMP1001", location: "Head Office", joined: "2015-03-26" },
  { empNo: "EMP1004", name: "Harsha Gunaratne", designation: "Procurement Manager", department: "Procurement", team: "Procurement", reportsTo: "EMP1001", location: "Head Office", joined: "2020-08-21" },
  { empNo: "EMP1005", name: "Tharindu Bandara", designation: "IT Manager", department: "IT", team: "IT", reportsTo: "EMP1001", location: "Head Office", joined: "2014-02-15" },
  { empNo: "EMP1006", name: "Kasun Fernando", designation: "Sales Manager", department: "Sales", team: "Sales Admin", reportsTo: "EMP1001", location: "Head Office", joined: "2016-03-03" },
  { empNo: "EMP1007", name: "Chamika Ranaweera", designation: "Area Sales Manager - Colombo", department: "Sales", team: "Colombo Sales", reportsTo: "EMP1006", location: "Head Office", joined: "2020-12-21" },
  { empNo: "EMP1008", name: "Prasanna Hewage", designation: "Area Sales Manager - Regional", department: "Sales", team: "Regional Sales", reportsTo: "EMP1006", location: "Field", joined: "2012-10-13" },
  { empNo: "EMP1009", name: "Nadeesha Silva", designation: "Operations Manager", department: "Operations", team: "Operations Office", reportsTo: "EMP1001", location: "Head Office", joined: "2019-11-24" },
  { empNo: "EMP1010", name: "Sunil Dharmapala", designation: "Warehouse Manager", department: "Operations", team: "Warehouse", reportsTo: "EMP1009", location: "Warehouse", joined: "2014-10-01" },
  { empNo: "EMP1011", name: "Anjali Mendis", designation: "Logistics Manager", department: "Operations", team: "Logistics", reportsTo: "EMP1009", location: "Warehouse", joined: "2020-02-02" },
  { empNo: "EMP1012", name: "Ishara Wickramasinghe", designation: "Customer Service Manager", department: "Customer Service", team: "CS Desk", reportsTo: "EMP1001", location: "Head Office", joined: "2012-04-08" },
  { empNo: "EMP1013", name: "Roshini Fonseka", designation: "Call Centre Manager", department: "Customer Service", team: "Call Centre", reportsTo: "EMP1012", location: "Head Office", joined: "2012-08-11" },
];

// --- 10 demo employees, one or two per team -------------------------------------------

interface Demo {
  empNo: string;
  name: string;
  designation: string;
  team: string; // team name, resolved to its manager
  joined: string;
}

const DEMOS: Demo[] = [
  { empNo: "EMP9001", name: "Ayesha Silva", designation: "Sales Executive", team: "Colombo Sales", joined: "2021-08-02" },
  { empNo: "EMP9002", name: "Tharaka Jayawardena", designation: "Senior Sales Executive", team: "Colombo Sales", joined: "2023-02-13" },
  { empNo: "EMP9003", name: "Madhavi Gunasekara", designation: "Sales Representative", team: "Regional Sales", joined: "2025-05-05" },
  { empNo: "EMP9004", name: "Isuru Bandara", designation: "Accountant", team: "Finance", joined: "2026-03-02" },
  { empNo: "EMP9005", name: "Hiruni Peiris", designation: "Software Engineer", team: "IT", joined: "2022-09-19" },
  { empNo: "EMP9006", name: "Lakmal Herath", designation: "Purchasing Assistant", team: "Procurement", joined: "2024-04-01" },
  { empNo: "EMP9007", name: "Sanduni Rajapaksa", designation: "Warehouse Assistant", team: "Warehouse", joined: "2019-11-25" },
  { empNo: "EMP9008", name: "Kasun Wickramasinghe", designation: "Logistics Coordinator", team: "Logistics", joined: "2025-11-03" },
  { empNo: "EMP9009", name: "Nadeesha Abeywickrama", designation: "Customer Service Executive", team: "CS Desk", joined: "2021-01-18" },
  { empNo: "EMP9010", name: "Chathura Samarasinghe", designation: "Call Centre Agent", team: "Call Centre", joined: "2024-10-07" },
];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
const emailOf = (name: string) => `${slug(name)}@${EMAIL_DOMAIN}`;
const dateObj = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** The n-th weekday after `from`. */
function workingDayAfter(from: string, n: number): string {
  let d = from;
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    if (isWorkingDay(d, new Set())) left -= 1;
  }
  return d;
}

async function remove(db: PrismaClient) {
  const demo = await db.employee.findMany({ where: { empNo: { in: DEMOS.map((p) => p.empNo) } }, select: { id: true } });
  const ids = demo.map((d) => d.id);
  if (!ids.length) return console.log("No demo employees found; nothing to remove.");
  await withTx(async (tx) => {
    const reqs = await tx.leaveRequest.findMany({ where: { employeeId: { in: ids } }, select: { id: true } });
    const reqIds = reqs.map((r) => r.id);
    await tx.approvalStep.deleteMany({ where: { OR: [{ requestId: { in: reqIds } }, { approverId: { in: ids } }, { actedById: { in: ids } }] } });
    await tx.ledgerEntry.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { requestId: { in: reqIds } }] } });
    await tx.emailOutbox.deleteMany({ where: { OR: [{ employeeId: { in: ids } }, { subject: { contains: "LR-" }, employeeId: null }] } });
    await tx.auditLog.updateMany({ where: { actorId: { in: ids } }, data: { actorId: null } });
    await tx.leaveRequest.deleteMany({ where: { id: { in: reqIds } } });
    await tx.employee.deleteMany({ where: { id: { in: ids } } }); // sessions + credentials cascade
  }, db);
  console.log(`Removed ${ids.length} demo employees and their requests. The company structure was left in place.`);
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed demo data when NODE_ENV=production.");
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL (or DATABASE_URL) is required.");
  const db = createPrismaClient(url, 2);
  try {
    if (process.argv.includes("--remove")) return await remove(db);

    const hr = await db.employee.findFirst({ where: { accessRole: "hr_manager" } });
    if (!hr) throw new Error("No HR manager yet. Run `npm run bootstrap` first.");
    if (hr.empNo !== "EMP1002") throw new Error(`The HR manager here is ${hr.empNo}; this demo expects EMP1002 (Ruwan Jayasinghe).`);
    const gm = await db.employee.findFirst({ where: { accessRole: "gm" } });
    if (gm && gm.empNo !== "EMP1001") throw new Error(`A different General Manager (${gm.empNo}) already exists; upload the real workbook instead of seeding demo data.`);

    const hash = await hashPassword(DEMO_PASSWORD);
    const before = new Set((await db.employee.findMany({ select: { empNo: true } })).map((e) => e.empNo));

    // 1. Departments and teams ------------------------------------------------------
    const deptId = new Map<string, number>();
    for (const name of new Set(MANAGERS.map((m) => m.department))) {
      deptId.set(name, (await db.department.upsert({ where: { name }, create: { name }, update: {} })).id);
    }
    const teamId = new Map<string, number>();
    for (const m of MANAGERS) {
      const t = await db.team.upsert({
        where: { departmentId_name: { departmentId: deptId.get(m.department)!, name: m.team } },
        create: { departmentId: deptId.get(m.department)!, name: m.team, location: m.location },
        update: { location: m.location },
      });
      teamId.set(m.team, t.id);
    }

    // 2. Managers ---------------------------------------------------------------------
    const ids = new Map<string, number>();
    for (const m of MANAGERS) {
      const role = m.empNo === "EMP1001" ? "gm" : m.empNo === "EMP1002" ? "hr_manager" : "employee";
      const e = await db.employee.upsert({
        where: { empNo: m.empNo },
        create: {
          empNo: m.empNo, name: m.name, email: emailOf(m.name), designation: m.designation, location: m.location,
          joinDate: dateObj(m.joined), accessRole: role, departmentId: deptId.get(m.department)!, teamId: teamId.get(m.team)!,
        },
        // Keep an email someone already set; fill the structure fields.
        update: {
          name: m.name, designation: m.designation, location: m.location, joinDate: dateObj(m.joined), active: true,
          departmentId: deptId.get(m.department)!, teamId: teamId.get(m.team)!,
          ...(role !== "employee" ? { accessRole: role } : {}),
        },
      });
      ids.set(m.empNo, e.id);
    }
    for (const m of MANAGERS) {
      await db.employee.update({ where: { id: ids.get(m.empNo)! }, data: { reportingManagerId: m.reportsTo ? ids.get(m.reportsTo)! : null } });
      await db.team.update({ where: { id: teamId.get(m.team)! }, data: { managerId: ids.get(m.empNo)! } });
    }
    // Managers that did not exist before get the demo email and password. People who
    // already existed (e.g. from a workbook upload) keep their own login untouched.
    const keptLogin: string[] = [];
    for (const m of MANAGERS) {
      if (m.empNo === "EMP1002") continue; // HR keeps the bootstrap login
      if (before.has(m.empNo)) {
        const has = await db.credential.findUnique({ where: { employeeId: ids.get(m.empNo)! } });
        if (has) {
          keptLogin.push(m.empNo);
          continue;
        }
      }
      await db.employee.update({ where: { id: ids.get(m.empNo)! }, data: { email: emailOf(m.name) } }).catch(() => undefined);
      await db.credential.upsert({
        where: { employeeId: ids.get(m.empNo)! },
        create: { employeeId: ids.get(m.empNo)!, passwordHash: hash, mustChangePassword: false },
        update: { passwordHash: hash, mustChangePassword: false, failedAttempts: 0, lockedUntil: null },
      });
    }

    // 3. Demo employees -----------------------------------------------------------------
    const managerOfTeam = (team: string) => MANAGERS.find((m) => m.team === team)!;
    for (const d of DEMOS) {
      const mgr = managerOfTeam(d.team);
      const e = await db.employee.upsert({
        where: { empNo: d.empNo },
        create: {
          empNo: d.empNo, name: d.name, email: emailOf(d.name), designation: d.designation, location: mgr.location,
          joinDate: dateObj(d.joined), departmentId: deptId.get(mgr.department)!, teamId: teamId.get(d.team)!,
          reportingManagerId: ids.get(mgr.empNo)!,
        },
        update: { name: d.name, email: emailOf(d.name), active: true, reportingManagerId: ids.get(mgr.empNo)!, teamId: teamId.get(d.team)!, departmentId: deptId.get(mgr.department)! },
      });
      ids.set(d.empNo, e.id);
      await db.credential.upsert({
        where: { employeeId: e.id },
        create: { employeeId: e.id, passwordHash: hash, mustChangePassword: false },
        update: { passwordHash: hash, mustChangePassword: false, failedAttempts: 0, lockedUntil: null },
      });
    }

    // 4. Opening balances and sample requests, first run only ------------------------------
    const demoIds = DEMOS.map((d) => ids.get(d.empNo)!);
    if ((await db.leaveRequest.count({ where: { employeeId: { in: demoIds } } })) === 0) {
      const today = todayInCompanyTz();
      const year = Number(today.slice(0, 4));
      const ledger = (empNo: string, leaveType: string, days: number, kind = "taken") =>
        db.ledgerEntry.create({ data: { employeeId: ids.get(empNo)!, year, leaveType, kind, days, source: "system", note: NOTE, createdById: hr.id } });
      await ledger("EMP9001", "annual", 9); await ledger("EMP9001", "casual", 3);
      await ledger("EMP9002", "annual", 12); await ledger("EMP9002", "casual", 6.5); await ledger("EMP9002", "medical", 2);
      await ledger("EMP9005", "annual", 6); await ledger("EMP9007", "annual", 13.5); await ledger("EMP9007", "annual", 2, "carry_forward");
      await ledger("EMP9008", "casual", 4); await ledger("EMP9009", "annual", 7);

      const actor = (empNo: string): Actor => ({
        id: ids.get(empNo)!, accessRole: empNo === "EMP1001" ? "gm" : empNo === "EMP1002" ? "hr_manager" : "employee", active: true,
      });
      const d = (n: number) => workingDayAfter(today, n);
      const request = async (empNo: string, input: Record<string, unknown>) => {
        const r = await submitRequest(actor(empNo), input, today, db);
        if (!r.ok) throw new Error(`${empNo}: ${r.error}`);
        return r.requestId;
      };

      await request("EMP9001", { leaveType: "annual", fromDate: d(10), toDate: d(11), halfDay: false, reason: "Family event" }); // pending
      await request("EMP9002", { leaveType: "casual", fromDate: d(5), toDate: d(5), halfDay: false, reason: "Personal errand" }); // pending
      await request("EMP9003", { leaveType: "medical", fromDate: d(3), toDate: d(5), halfDay: false, reason: "Surgery recovery" }); // pending, proof needed
      await request("EMP9004", { leaveType: "annual", fromDate: today, toDate: today, halfDay: false, reason: "Urgent travel" }); // short notice
      await request("EMP9005", { leaveType: "annual", fromDate: d(15), toDate: d(21), halfDay: false, reason: "Holiday trip" }); // over 5 days: two approvers
      await request("EMP9010", { leaveType: "casual", fromDate: d(6), toDate: d(6), halfDay: false, reason: "Bank appointment" }); // pending
      const a1 = await request("EMP9007", { leaveType: "annual", fromDate: d(7), toDate: d(7), halfDay: false, reason: "Moving house" });
      await approveRequestStep(actor("EMP1010"), a1, { comment: "Approved" }, db);
      const a2 = await request("EMP9008", { leaveType: "casual", fromDate: d(2), toDate: d(2), halfDay: true, reason: "Clinic visit" });
      await approveRequestStep(actor("EMP1011"), a2, {}, db);
      const a3 = await request("EMP9006", { leaveType: "medical", fromDate: d(2), toDate: d(2), halfDay: false, reason: "Dental" });
      await approveRequestStep(actor("EMP1004"), a3, {}, db);
      const r1 = await request("EMP9009", { leaveType: "annual", fromDate: d(4), toDate: d(4), halfDay: false, reason: "Long weekend" });
      await rejectRequestStep(actor("EMP1012"), r1, { comment: "Stock take that week, please pick another date" }, db);
    }

    // 5. Report ---------------------------------------------------------------------------------
    const table = [
      ...MANAGERS.filter((m) => m.empNo !== "EMP1002" && !keptLogin.includes(m.empNo)).map((m) => ({
        Role: m.empNo === "EMP1001" ? "General manager" : "Manager",
        Name: m.name, "Emp no": m.empNo, Team: `${m.department} / ${m.team}`, Email: emailOf(m.name), Password: DEMO_PASSWORD,
      })),
      ...DEMOS.map((p) => ({
        Role: "Employee", Name: p.name, "Emp no": p.empNo, Team: p.team, Email: emailOf(p.name), Password: DEMO_PASSWORD,
      })),
    ];
    console.table(table);
    console.log("HR manager: EMP1002 Ruwan Jayasinghe: use the password you set for the bootstrap account.");
    if (keptLogin.length) console.log(`Existing logins kept untouched for: ${keptLogin.join(", ")}`);
    console.log(`Structure: ${deptId.size} departments, ${teamId.size} teams, ${MANAGERS.length} managers.`);
    console.log("Sign in with the email or the employee number. Remove the demo employees with: npm run seed:demo -- --remove");
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
