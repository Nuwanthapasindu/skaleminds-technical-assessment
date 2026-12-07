# ABC Leave: employee leave management

A web app for ABC Technologies (150 staff) that replaces an HR Excel workbook and
approval emails. Staff request leave, approvers decide, and everyone can see their
own balance.

**Live demo:** <https://skaleminds-technical-assessment.vercel.app> (sign in with a
[demo account](#try-it))

![HR manager dashboard](docs/images/hr-dashboard.png)

**Stack:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Prisma 7,
PostgreSQL (hosted on Supabase), Vitest, Recharts.

## What it does

| Role | Can do |
| --- | --- |
| Employee | See balances, request full or half days with a live preview, cancel pending requests |
| Reporting manager | Approve or reject requests from direct reports, see the team's leave history and dashboard |
| General manager | Approve the managers' leave, override the notice rule, see the whole organisation and its leave history |
| HR manager | Second approver on long requests, see every request and its approval history, manage accounts, holidays and balances, upload the company structure |

Main leave rules:

- 14 annual, 7 casual and 7 medical days a year for permanent staff, with staged
  entitlement for new joiners.
- Weekends and public holidays are not counted.
- Annual leave needs 3 working days' notice unless the HR manager or GM overrides it.
- A request of more than 5 working days also needs the HR manager.
- Days beyond the balance are recorded as no-pay leave.

## How it works

### Leave request and approval

```mermaid
flowchart TD
    A(["Sign in"]) --> B{"Temporary password?"}
    B -- yes --> C["Choose a new password"]
    B -- no --> D["Dashboard for your role"]
    C --> D
    D --> E["Pick leave type and dates"]
    E --> F["Live preview: working days, balance, approvers"]
    F --> G["Submit: status is Pending"]
    G --> H{"Reporting manager decides"}
    G -- "employee cancels while pending" --> X["Cancelled"]
    H -- reject --> R["Rejected"]
    H -- approve --> I{"Over 5 working days<br/>or short notice?"}
    I -- no --> K["Approved: balance deducted,<br/>any excess is no-pay"]
    I -- yes --> J{"HR manager decides"}
    J -- reject --> R
    J -- approve --> K
    K --> L["Leave history for managers, HR and GM"]
    R --> L
    X --> L
```

- Short-notice annual leave also needs an **override** by the HR manager or GM before
  it can be approved.
- The HR manager can decide on behalf of an absent approver.
- For the HR manager's own leave, the GM takes the second step. No second step is added
  if that person is already the first approver.

### HR administration

```mermaid
flowchart LR
    HR(["HR manager"]) --> U["Upload company workbook"]
    U --> V["Safety checks and validation"]
    V --> P{"Preview and balance<br/>check correct?"}
    P -- confirm --> S["Departments, teams, employees,<br/>balances and logins saved"]
    P -- "discard or errors" --> N["Nothing is saved"]
    HR --> M["Reset passwords,<br/>activate or deactivate accounts"]
    HR --> HO["Manage public holidays"]
    HR --> AD["Adjust leave balances"]
```

## Run it locally

You need Node.js 22.9 or later and Docker (or any PostgreSQL 16 database).

```bash
npm install

# A local database. Skip this if you use Supabase.
docker run -d --name leave-db -e POSTGRES_PASSWORD=localpw -e POSTGRES_DB=leave \
  -p 127.0.0.1:5432:5432 postgres:16-alpine

cp .env.example .env
```

In `.env`, set both connection strings. For the local database above:

```bash
DATABASE_URL="postgresql://postgres:localpw@127.0.0.1:5432/leave"
DIRECT_URL="postgresql://postgres:localpw@127.0.0.1:5432/leave"
```

Then:

```bash
npm run db:migrate   # create the tables
npm run bootstrap    # create the HR manager login from the HR_BOOTSTRAP_* values
npm run seed:demo    # optional: company structure, demo staff and sample requests
npm run dev          # http://localhost:3000
```

## Try it

Sign in with an employee number, on the live demo or on your own copy. These are dummy
passwords. Locally, the HR account comes from `npm run bootstrap`
(`HR_BOOTSTRAP_PASSWORD` in `.env`) and the others from `npm run seed:demo`.

| Role | Employee number | Password |
| --- | --- | --- |
| Employee | `EMP9001` | `Demo@Leave2026` |
| Reporting manager of EMP9001 | `EMP1007` | `Demo@Leave2026` |
| General manager | `EMP1001` | `Demo@Leave2026` |
| HR manager | `EMP1002` | `Password@1234` (a fresh local setup asks you to change it at first sign-in) |

A short tour:

1. As `EMP9001`, request a day of casual leave and note the preview of balance and approver.
2. As `EMP1007`, approve it under **Approvals**, then find it under **Leave history**.
3. As `EMP1002`, open **Company structure**. If you have the company workbook (sheets
   "Leave Balances" and "Departments"), upload it to get a preview and a balance check
   before anything is saved. The workbook holds employee data, so it is not in this
   repository.

The demo password is public. Never seed a database that will hold real staff.

## Design decisions

- **Rules are a pure module.** `src/lib/leave-core.ts` has no database, framework or
  clock access. Dates are `YYYY-MM-DD` strings and "today" is passed in, so every
  rule can be unit tested.
- **Authorisation is checked on the server, in one place.** Each page and action
  validates the session against the database, and queries are scoped by role in SQL.
  Another person's record returns "not found".
- **Server-side sessions.** Passwords use argon2id. The cookie holds a random token
  and only its hash is stored, so a session can be revoked at once. Accounts lock
  after 5 failed sign-ins.
- **Safe writes.** Each write is one transaction, and approval locks the request row,
  so two approvals at once cannot deduct leave twice.
- **Untrusted uploads.** The workbook is checked for size, macros and zip bombs,
  formulas are never evaluated, and nothing is saved until HR confirms the preview.
- **Locked-down database.** Row-level security blocks Supabase's public Data API.
  A least-privilege role for the app is available through
  `npm run db:provision-app-role`.

Changes from the original plan in `docs/`: real password sign-in instead of a demo
user picker, Prisma instead of raw SQL, Supabase instead of a database container,
and the company structure is uploaded in the app instead of by a script.

HR has not answered every question in the plan. The notice period, long-request
threshold, medical proof limit, carry-forward cap and backdating limit are rows in
the `settings` table. The other defaults are listed in
[`docs/00-README-MVP-Plan.md`](docs/00-README-MVP-Plan.md).

## Project layout

```
src/app/         pages and server actions
src/components/  UI and charts
src/lib/         rules engine, workflow, auth, workbook import, dashboard queries
prisma/          schema and migrations
scripts/         first login, demo data, database role
tests/           integration tests
docs/            requirements
```

## Tests

```bash
npm test          # unit tests, no database
npm run lint
npm run typecheck
```

Tests that need the workbook are skipped unless a copy is at
`docs/Leave Balances 2026.xlsx`. That includes all the integration tests.

Integration tests **wipe tables**, so give them their own local database. They refuse
any host other than this machine.

```bash
docker run -d --name leave-test-db -e POSTGRES_PASSWORD=testpw -e POSTGRES_DB=leave_test \
  -p 127.0.0.1:5434:5432 postgres:16-alpine
DIRECT_URL=postgresql://postgres:testpw@127.0.0.1:5434/leave_test npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://postgres:testpw@127.0.0.1:5434/leave_test npm run test:int
```

## Not built yet

- The 10:00 reminder job and email sending (emails are queued in `email_outbox`)
- Installable PWA (manifest and service worker)
- Contract-staff data
- Year-end carry-forward run and the 31 March lapse
- Two-factor sign-in
- Browser tests in the repository
- A production Docker image (the current one runs the development server)
