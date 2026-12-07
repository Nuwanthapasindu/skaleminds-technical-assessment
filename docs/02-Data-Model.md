# Part B: Data model (PostgreSQL 16)

Save this as `db/init/001-schema.sql`. Docker's Postgres image runs every file in `/docker-entrypoint-initdb.d` the first time the data volume is created, so the schema and settings appear on first `docker compose up`. To re-run it from scratch: `docker compose down -v`, then `docker compose up`.

Tables are created in dependency order (`leave_requests` before `ledger`).

```sql
CREATE TABLE employees (
  id                   SERIAL PRIMARY KEY,
  emp_no               TEXT UNIQUE NOT NULL,        -- EMP1001
  name                 TEXT NOT NULL,
  email                TEXT,                        -- not in the workbook; fill later
  department           TEXT,
  team                 TEXT,
  designation          TEXT,
  location             TEXT,
  join_date            DATE NOT NULL,
  employment_type      TEXT NOT NULL DEFAULT 'permanent'
                       CHECK (employment_type IN ('permanent','contract')),
  reporting_manager_id INTEGER REFERENCES employees(id),   -- NULL only for the GM
  access_role          TEXT NOT NULL DEFAULT 'employee'
                       CHECK (access_role IN ('employee','gm','hr_manager')),
  active               BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE holidays (
  date DATE PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES
  ('NOTICE_ANNUAL_DAYS', '3'),
  ('LONG_REQUEST_DAYS', '5'),
  ('MEDICAL_PROOF_DAYS', '2'),
  ('CARRY_FORWARD_MAX', '5'),
  ('BACKDATE_MAX_WORKING_DAYS', '3');   -- placeholder, not decided by HR

CREATE SEQUENCE leave_ref_seq;           -- ref = 'LR-' || year || '-' || lpad(nextval, 4, '0')

CREATE TABLE leave_requests (
  id             SERIAL PRIMARY KEY,
  ref            TEXT UNIQUE NOT NULL,
  employee_id    INTEGER NOT NULL REFERENCES employees(id),
  leave_type     TEXT NOT NULL CHECK (leave_type IN ('annual','casual','medical')),
  from_date      DATE NOT NULL,
  to_date        DATE NOT NULL,
  half_day       BOOLEAN NOT NULL DEFAULT FALSE,
  requested_days NUMERIC(5,1) NOT NULL,
  reason         TEXT,
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected','cancelled')),
  current_step   INTEGER NOT NULL DEFAULT 1,
  short_notice   BOOLEAN NOT NULL DEFAULT FALSE,
  override_by    INTEGER REFERENCES employees(id),
  override_at    TIMESTAMPTZ,
  proof_required BOOLEAN NOT NULL DEFAULT FALSE,
  proof_received BOOLEAN NOT NULL DEFAULT FALSE,
  paid_days      NUMERIC(5,1),                -- set at final approval
  no_pay_days    NUMERIC(5,1),                -- set at final approval
  submitted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at     TIMESTAMPTZ
);

-- Balance ledger: balance = entitlement(rule) + carry_forward + adjustment - taken
CREATE TABLE ledger (
  id          SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  year        INTEGER NOT NULL,
  leave_type  TEXT NOT NULL CHECK (leave_type IN ('annual','casual','medical','no_pay')),
  kind        TEXT NOT NULL CHECK (kind IN ('carry_forward','taken','adjustment')),
  days        NUMERIC(5,1) NOT NULL,          -- always positive; sign comes from kind
  request_id  INTEGER REFERENCES leave_requests(id),
  note        TEXT,
  created_by  INTEGER REFERENCES employees(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE approval_steps (
  id          SERIAL PRIMARY KEY,
  request_id  INTEGER NOT NULL REFERENCES leave_requests(id),
  step_no     INTEGER NOT NULL,
  approver_id INTEGER NOT NULL REFERENCES employees(id),
  decision    TEXT NOT NULL DEFAULT 'pending'
              CHECK (decision IN ('pending','approved','rejected')),
  acted_by    INTEGER REFERENCES employees(id),   -- differs from approver_id when HR acts on behalf
  on_behalf   BOOLEAN NOT NULL DEFAULT FALSE,
  override    BOOLEAN NOT NULL DEFAULT FALSE,
  comment     TEXT,
  decided_at  TIMESTAMPTZ,
  UNIQUE (request_id, step_no)
);

CREATE TABLE email_outbox (
  id          SERIAL PRIMARY KEY,
  employee_id INTEGER REFERENCES employees(id),
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);

CREATE INDEX ledger_lookup  ON ledger (employee_id, year, leave_type);
CREATE INDEX steps_approver ON approval_steps (approver_id, decision);
CREATE INDEX requests_emp   ON leave_requests (employee_id, status);
```

## Driver settings (do these in `src/lib/db.ts`, or dates will be wrong)

The `pg` driver turns Postgres types into JavaScript objects that break the core logic. Set parsers once at startup:

```ts
import { Pool, types } from "pg";
types.setTypeParser(1082, (v) => v);          // DATE -> "YYYY-MM-DD" string, no timezone shift
types.setTypeParser(1700, (v) => parseFloat(v)); // NUMERIC -> number
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
```

- All dates in the app are `"YYYY-MM-DD"` strings, as the core logic expects.
- The core never reads the clock. The server computes today's date in Asia/Colombo with `new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Colombo" })` and passes it in.

## Transactions

- Every write path (submit, approve, reject, cancel, import) runs in one `BEGIN` ... `COMMIT`, using a client from the pool.
- On approve and reject, first run `SELECT ... FROM leave_requests WHERE id = $1 FOR UPDATE`, so two clicks cannot approve the same step twice.
- Final approval writes the request update, the ledger entries and the step update in the same transaction.

## Notes

- Entitlement is computed by `entitlement()` in `01-Core-Logic.md`, not stored. The ledger holds only carry-forward, adjustments and taken days.
- `access_role` stores only GM and HR manager. A manager is derived: an employee who is `reporting_manager_id` of someone else.
