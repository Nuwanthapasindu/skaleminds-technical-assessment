import "dotenv/config";
import { defineConfig } from "prisma/config";

// Hosted on Supabase. Migrations need a DIRECT (or session-mode) connection:
// DIRECT_URL, port 5432. The running app uses the pooled DATABASE_URL.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "" },
});
