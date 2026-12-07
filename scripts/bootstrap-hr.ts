/**
 * Creates the first login: the HR manager. Run once after the schema exists
 * (compose runs it automatically). Idempotent: does nothing when an HR manager
 * is already present. The HR manager then signs in, is forced to change the
 * password, and uploads the company structure workbook.
 *
 *   HR_BOOTSTRAP_EMP_NO, HR_BOOTSTRAP_NAME, HR_BOOTSTRAP_EMAIL (optional),
 *   HR_BOOTSTRAP_PASSWORD, DIRECT_URL
 */
import { z } from "zod";
import { createPrismaClient, withTx } from "../src/lib/db";
import { hashPassword, validatePassword } from "../src/lib/auth/password";
import { writeAudit } from "../src/lib/auth/audit";

const isProduction = process.env.NODE_ENV === "production";

const schema = z.object({
  empNo: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/, "HR_BOOTSTRAP_EMP_NO must be letters/digits"),
  name: z.string().trim().min(2).max(150),
  email: z
    .string()
    .trim()
    .max(254)
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.email().nullable()),
  password: z.string().min(1).max(128),
});

async function main() {
  const parsed = schema.safeParse({
    empNo: process.env.HR_BOOTSTRAP_EMP_NO,
    name: process.env.HR_BOOTSTRAP_NAME,
    email: process.env.HR_BOOTSTRAP_EMAIL,
    password: process.env.HR_BOOTSTRAP_PASSWORD,
  });
  if (!parsed.success) {
    throw new Error(`Invalid bootstrap settings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  const { empNo, name, email, password } = parsed.data;

  if (isProduction && (/change-me/i.test(password) || password === "Password@1234")) {
    throw new Error("HR_BOOTSTRAP_PASSWORD is still the .env.example placeholder; refusing to run in production");
  }
  const problems = validatePassword(password, { empNo, name, email });
  if (problems.length) {
    throw new Error(`HR_BOOTSTRAP_PASSWORD is not acceptable: ${problems.join(" ")}`);
  }

  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL is required");
  const client = createPrismaClient(url, 2);
  try {
    const passwordHash = await hashPassword(password);
    const created = await withTx(async (tx) => {
      if (await tx.employee.findFirst({ where: { accessRole: "hr_manager" }, select: { id: true } })) return false;
      if (await tx.employee.findUnique({ where: { empNo }, select: { id: true } })) {
        throw new Error(`Employee ${empNo} already exists but is not the HR manager; refusing to promote it`);
      }
      const created = await tx.employee.create({
        data: {
          empNo,
          name,
          email,
          designation: "HR Manager",
          joinDate: new Date("2000-01-01T00:00:00.000Z"), // placeholder until the structure upload
          accessRole: "hr_manager",
          credentials: { create: { passwordHash, mustChangePassword: true } },
        },
        select: { id: true },
      });
      await writeAudit(tx, { actorId: null, action: "bootstrap.hr_created", targetType: "employee", targetId: created.id, detail: { empNo } });
      return true;
    }, client);
    console.log(
      created
        ? `Created HR manager login for ${empNo}. Sign in with that employee number; a password change is required.`
        : "An HR manager already exists; nothing to do.",
    );
  } finally {
    await client.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
