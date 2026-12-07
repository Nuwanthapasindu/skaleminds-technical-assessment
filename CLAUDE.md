# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Freshly scaffolded `create-next-app` project (App Router, TypeScript, Tailwind) with no commits yet. `app/page.tsx` is still the default starter page and `app/layout.tsx` still has the "Create Next App" metadata. There is no test runner, database, or API layer yet.

## Project goal and docs

The target is an employee leave management system for ABC Technologies (150 staff). All requirements live in `docs/`; read `docs/Leave Management System Plan.md` before implementing anything. It defines roles, leave policy, the one- or two-step approval workflow, the balance-ledger data model, the 10:00 Sri Lanka time approver reminder email, Excel migration, and the phased delivery plan.

Everything in the plan outside its "Open questions" section is confirmed, except items marked "Proposed" or "to confirm". Do not guess answers to open questions (backdating limit, notice-rule counting, override mechanism, second approver for HR manager and GM, contract-staff rules, and so on). Make them configurable settings where possible and ask the product owner.

## Commands

Uses npm (`package-lock.json`).

- `npm run dev` — dev server at http://localhost:3000 (Turbopack)
- `npm run build` / `npm start` — production build / serve
- `npm run lint` — ESLint (flat config, `eslint-config-next` core-web-vitals + typescript)
- Type-check: `npx tsc --noEmit`

No test framework is installed, so there is no test command yet.

## Next.js version caveat

`next` is 16.5.0 with React 19.3 — newer than most training data. `AGENTS.md` requires reading the relevant guide in `node_modules/next/dist/docs/` (`app/`, `pages/`, `architecture/`, etc.) before writing Next.js code, and heeding deprecation notices. `next dev` writes and restores the managed blocks in `AGENTS.md`; leave them alone. That file also describes an end-of-task feedback pass (`npx --no-install next internal agent-feedback-instructions`) that applies only if you hit meaningful Next.js issues.

## Configuration worth knowing

- `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true` (opt-in caching model; check the docs for how data fetching and caching behave under it) plus `experimental.agentFeedback`.
- Tailwind v4 is wired through a Turbopack rule in `next.config.ts` (`*.css` → `@tailwindcss/turbopack`), not a PostCSS config. Theme tokens live in `app/globals.css` via `@theme inline`, with light/dark CSS variables.
- Root layout types its props with the global `LayoutProps<"/">` helper (generated route types in `.next/types`), not a hand-written interface. Run `next dev` or `next build` to regenerate them if types are missing.
- Path alias: `@/*` maps to the repo root.
- `.claude/settings.json` pre-allows npm/yarn dev/build/lint, Prisma commands, and read-only git commands, and denies reading or editing `.env*` files (except `.env.example`). It also blanks the commit/PR attribution.
