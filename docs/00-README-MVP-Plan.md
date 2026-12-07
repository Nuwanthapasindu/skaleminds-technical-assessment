# Leave Management System: 30-minute MVP build plan

Company: ABC Technologies. Date: 2026-12-07. Full requirements: `Leave-Management-System-Plan.md`.

**Stack (decided by the product owner): Next.js PWA, PostgreSQL, Docker Compose.**

**What this is.** The full plan split into parts, with a cut line for a 30-minute build. Part A (core logic) is the heart: if time runs out, everything else can be thin, but Part A and its tests cannot.

## Instructions for Claude Code

1. Read all seven files in this set before writing code.
2. Build in the order in "Build order" below, using the time boxes as a guide.
3. Do not stop to ask about the undecided items. Use the MVP defaults table below, keep each default in one config place, and keep going.
4. After Part A, run `npm test`. Do not start Part B until Part A's tests pass.
5. When finished, list which defaults you used and which parts you cut.

## File index

| File | Part | What it holds |
| --- | --- | --- |
| `01-Core-Logic.md` | A | Rules engine in TypeScript: working days, entitlements, balances, notice rule, no-pay split, approval routing, state machine, test cases |
| `02-Data-Model.md` | B | PostgreSQL schema, driver settings, transactions |
| `03-Workflow-API-Screens.md` | C, D | Next.js pages, server actions, permissions, session, PWA |
| `04-Import-and-Seed.md` | B | Loading the 130 permanent employees and opening balances from the Excel workbook |
| `05-Reminders-and-Later.md` | E | 10:00 reminder worker, then the backlog after the MVP |
| `06-Docker-and-Project-Layout.md` | Setup | Docker Compose, Dockerfile, folder layout, commands |

## Stack

| Layer | Choice |
| --- | --- |
| App | Next.js (App Router) with TypeScript, server components and server actions, installable PWA |
| Database | PostgreSQL 16 in Docker, plain SQL via the `pg` driver (no ORM, for speed) |
| Core logic | Pure TypeScript module with no imports from Next.js or the database, tested with Vitest |
| Reminder job | A separate `worker` container running `node-cron` in Asia/Colombo |
| Excel import | `exceljs` in a one-off script |
| Run | `docker compose up --build` |

## Parts, priority and time box

Next.js and Docker setup takes longer than a single-file stack, so setup gets 6 minutes.

| Part | What | Priority | Time box |
| --- | --- | --- | --- |
| Setup | Next.js project, Docker Compose, Postgres with schema | Must | 0 to 6 min |
| A. Core logic | `leave-core.ts` plus `leave-core.test.ts` | Must | 6 to 14 min |
| B. Data and import | DB helpers, import script, reconciliation | Must | 14 to 19 min |
| C. Workflow | Server actions: submit, approve, reject, cancel, balances | Must | 19 to 25 min |
| D. Pages and PWA | Plain pages for 4 roles, manifest and service worker | Must, plain is fine | 25 to 29 min |
| E. Reminder worker | 10:00 weekday list written to an outbox | Should | 29 to 30 min |

**Cut line.** If behind at minute 25, drop in this order: E first, then HR admin pages other than holidays, then manager history pages. Keep the PWA manifest (it takes one minute). Never drop Part A, its tests, the approval chain or the balance page (the balance page is the original problem being fixed).

## MVP defaults for undecided items

These were open in the plan. Use these so the build is not blocked. Each is a setting or a one-line change.

| Item | MVP default | Status |
| --- | --- | --- |
| Login | Pick-a-user dropdown, no password, signed cookie | Demo only; replace before real use |
| Backdating limit | 3 working days, setting `BACKDATE_MAX_WORKING_DAYS` | Placeholder; HR has not decided |
| Notice counting | Working days from submission date up to, not including, the first leave day must be 3 or more | To confirm |
| Override mechanism | A short-notice annual request needs approval by the HR manager or GM (not the requester) with the override box ticked | To confirm |
| Second approver on over-5-day requests | HR manager. If that person is the requester or already the first approver, skip the step | To confirm |
| New-joiner casual leave | 0.5 per completed month since joining, accrued to date | Matches all 130 workbook rows; to confirm |
| Contract staff | 7 annual, 7 casual, 7 medical, no carry-forward, full entitlement from joining. Not loaded in the MVP because their file is not provided | To confirm |
| Medical proof | Flag when more than 2 working days; HR marks received; does not block approval | To confirm |
| Pending requests and balance | Pending days are not reserved; the paid and no-pay split is computed at final approval | To confirm |
| Half days | Only on a single working day | To confirm |
| No-pay | Created only automatically from excess; employees cannot request it directly | As HR answered |
| Leave spanning a year end | All days charged to the year of the first leave day | To confirm |
| Carry-forward lapse on 31 March | Not enforced in the MVP | Later |
| Emails | Written to an `email_outbox` table and printed to the worker's console | The workbook has no email addresses |
| Holidays | Seed only 2026-11-24 (Il Poya). HR adds the rest on the holiday page | Data missing |
| Timezone | Asia/Colombo for "today" and for the 10:00 job | Confirmed |
| PWA | Installable, caches static assets only, no offline writes | MVP choice |

## Definition of done

- `docker compose up --build` starts the database, app (http://localhost:3000) and worker.
- `npm test` passes, including every case in `01-Core-Logic.md`.
- The import loads 130 employees, and each computed 2026 balance equals the workbook's (entitlement + carry-forward - taken).
- An employee can log in, see their balances, submit a request and cancel it while pending.
- A manager can approve or reject. A request over 5 working days then goes to the HR manager.
- A short-notice annual request cannot become Approved without an HR manager or GM override.
- Approval writes ledger entries, and the employee's balance changes.
- The app is installable as a PWA (valid manifest, icons and a registered service worker).
