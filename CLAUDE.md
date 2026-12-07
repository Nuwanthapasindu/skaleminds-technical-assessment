# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Employee leave management system for ABC Technologies (150 staff): Next.js 16 App Router + TypeScript + Tailwind 4, **Prisma 7 on Supabase PostgreSQL**. Requirements live in `docs/` (read `docs/Leave Management System Plan.md` and `docs/00`–`06`). Everything in the plan outside "Open questions" is confirmed; unresolved HR decisions use the MVP defaults in `docs/00-README-MVP-Plan.md` and are kept in the `settings` table. Do not guess answers to open questions: make them settings and ask the product owner.

Deliberate deviations from `docs/`: real email/employee-number + password sign-in with server-side sessions (docs had a demo dropdown); Prisma instead of raw `pg`; Supabase instead of local Docker Postgres; company structure is loaded by the HR manager uploading the Excel workbook in-app (no CLI import).

## Commands

- `npm run dev` / `npm run build` / `npm start`; `npm run lint`; `npm run typecheck`
- `npm test` — unit tests only (`src/**/*.test.ts`, no database): rules engine, passwords, workbook parser/validator, CSV
- Single test: `npx vitest run src/lib/leave-core.test.ts -t "chain"`
- `npm run test:int` — integration tests against a **throwaway local Postgres** (they wipe tables). Needs `TEST_DATABASE_URL` on loopback; the helper refuses any other host so the hosted DB is never touched:
  ```
  docker run -d --name leave-test-db -e POSTGRES_PASSWORD=testpw -e POSTGRES_DB=leave_test -p 127.0.0.1:5434:5432 postgres:16-alpine
  DIRECT_URL=postgresql://postgres:testpw@127.0.0.1:5434/leave_test npx prisma migrate deploy
  TEST_DATABASE_URL=postgresql://postgres:testpw@127.0.0.1:5434/leave_test npm run test:int
  ```
- Database: `npm run db:migrate` (`prisma migrate deploy`), `npm run db:migrate:dev`, `npm run bootstrap` (first HR login), `npm run db:provision-app-role` (gives the `leave_app` role a password), `npm run seed:demo` loads the company structure plus 10 demo employees with a shared, well-known password (`-- --remove` deletes the 10 demo employees only). Never use a database seeded this way for real staff.
- `.env` (git-ignored, never read or edit it; see `.env.example`): `DATABASE_URL` pooled runtime connection, `DIRECT_URL` direct/session connection for migrations and scripts, optional `DATABASE_CA_CERT`, `HR_BOOTSTRAP_*`, `TRUST_PROXY`.

## Next.js 16 caveats

`next` 16.5 / React 19.3 is newer than most training data; `AGENTS.md` requires reading the matching guide in `node_modules/next/dist/docs/` before Next-specific code. Things that bit this project:

- `cacheComponents` is on. Anything reading `cookies()` must be under `<Suspense>`; `(app)/layout.tsx` is a static shell with Suspense around the nav. **Every page folder under `(app)` needs its own `loading.tsx`**: `(app)/loading.tsx` only covers the first load, and without a closer boundary Next reports "uncached data during a navigation" (the stack misleadingly points at the layout, most likely because `getCurrentUser` is shared through React `cache()`). **Do not call `new Date()` / `Date.now()` in render-path code** (it fails prerender validation): use SQL `now()` (see `validateSession`) or pass the date in.
- `src/proxy.ts` replaces `middleware.ts`. It is only an optimistic "has a cookie" redirect. Real session validation is in `src/lib/auth/dal.ts` on every page/action.
- Constants imported from a `"use client"` module become client references in server components; keep shared constants in plain modules (`components/chart-series.ts`).
- CSP is a static header in `next.config.ts` with `'unsafe-inline'` for scripts/styles: a per-request nonce cannot be applied to the prerendered shell, so a nonce/`strict-dynamic` policy blocks hydration. Everything else in the policy is strict. Revisit with hash-based CSP (`experimental.sri`) when stable.
- Pages that call `notFound()` after streaming starts still return HTTP 200 with the 404 body; authorization is real (no data in the body), only the status code is soft.

## Architecture

**Rules engine** `src/lib/leave-core.ts`: pure TypeScript (no DB/Next/clock). All dates are `"YYYY-MM-DD"` strings with UTC-only math; callers pass today's date (Asia/Colombo via `todayInCompanyTz`). Working days, notice rule, backdating, entitlement (joining-year/second-year/contract rules), balance = entitlement + carry-forward + adjustments − taken, no-pay split, approval chain (`buildChain`), `canAct`/`canOverride`, and the request state machine. Everything else calls it; it is the most heavily tested module.

**Data layer** `src/lib/db.ts` (Prisma client over `@prisma/adapter-pg`, `withTx`, `dateStr`/`toDate`/`num` converters — the core wants strings/numbers, Prisma returns `Date`/`Decimal`). Raw SQL goes through `Prisma.sql` with `::float8`/`::int`/`to_char` casts. Every write path is one transaction; approve/reject lock the request row with `SELECT … FOR UPDATE`.

**Schema** `prisma/schema.prisma` + `prisma/migrations/`: enum-like columns are strings guarded by CHECK constraints added in raw SQL in the migration (also partial unique indexes: one GM, one HR manager, case-insensitive email). The balance ledger (`ledger`) is append-only apart from replace-by-`source='workbook_2026'` on re-upload. Departments → teams → employees; `reporting_manager_id` (not team) drives approval routing.

**Hosting/security model (Supabase)**: migration 2 enables RLS on every table with no policy for `anon`/`authenticated` and revokes their grants, so Supabase's Data API reaches nothing. The app should connect as `leave_app` (no DDL, append-only `audit_log`, explicit RLS policies); until `db:provision-app-role` is run it uses `postgres`.

**Auth** `src/lib/auth/`: argon2id passwords; opaque 256-bit session token in an HttpOnly cookie (`__Host-sid` in prod), only its SHA-256 stored; idle 30 min / absolute 8 h; lockout after 5 failures + identifier/IP throttle; one generic failure response with equalised timing; forced password change on first login (temp passwords from the upload/reset, shown once); all sessions revoked on password change/reset/deactivate. `dal.ts` (`requireUser`, `requireRole`, `getActionUser`) is called first in every page, Server Action and route; `policy.ts` holds role-level permissions; `scope.ts` scopes data in SQL (org / team subtree / self). Foreign objects return "not found", never "forbidden".

**Workflow** `src/lib/workflow.ts` (services; take the acting user and re-check permissions) behind thin Server Actions in `src/app/(app)/actions.ts`. **HR admin** `src/lib/admin.ts` + `src/app/(app)/admin/actions.ts`.

**Structure upload** `src/lib/structure-import/`: `zip-guard` (size, ZIP signature, macros, zip-bomb check on the central directory) → `parse` (columns found by header name; values only, formulas never evaluated; workbook sheets "Leave Balances" + "Departments") → `validate` (duplicates, reporting-line cycles, GM/HR rules, entitlement reconciliation vs workbook, blocks apply on any difference) → `service` (preview stored in `import_batches`, confirm within 30 min, only the uploader, claimed once) → `apply` (bulk upserts in one transaction, nothing truncated, temp credentials returned once). HR manager only; the GM has read-only structure.

**Dashboard** `src/lib/dashboard.ts` derives scope from the user's role (employee: own; manager: reporting subtree; HR/GM: organisation with department/team filter that can only narrow). Charts are Recharts client components in `src/components/charts.tsx` following the dataviz rules (validated palette, ≤24px bars, legend + table view for every chart); server-rendered pieces in `components/dash.tsx`. Monthly charts reflect requests made in the system; the workbook only carries year-to-date totals.

## Not built yet

10:00 reminder worker (`email_outbox` is written on submit/decision, nothing sends it), PWA manifest/service worker, contract-staff data, year-end carry-forward run, 31 March lapse, SMTP, TOTP 2FA.
