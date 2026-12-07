/**
 * One-off: gives the `leave_app` role (created by the hardening migration) a
 * login and password, so the running app can connect with least privilege
 * instead of as the database owner.
 *
 *   APP_DB_PASSWORD=... npm run db:provision-app-role
 *
 * Then set DATABASE_URL to use user `leave_app` (on Supabase's pooler the user
 * name is `leave_app.<project-ref>`) with that password.
 */
import { createPrismaClient } from "../src/lib/db";
import { validatePassword } from "../src/lib/auth/password";

async function main() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  const password = process.env.APP_DB_PASSWORD;
  if (!url) throw new Error("DIRECT_URL is required");
  if (!password) throw new Error("APP_DB_PASSWORD is required");
  if (validatePassword(password).length) {
    throw new Error("APP_DB_PASSWORD must be at least 12 characters and not a common password");
  }
  const client = createPrismaClient(url, 1);
  try {
    // Identifiers and literals cannot be bound; quote the literal ourselves.
    const literal = `'${password.replace(/'/g, "''")}'`;
    await client.$executeRawUnsafe(`ALTER ROLE leave_app WITH LOGIN PASSWORD ${literal}`);
    console.log("leave_app can now log in. Point DATABASE_URL at it.");
  } finally {
    await client.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
