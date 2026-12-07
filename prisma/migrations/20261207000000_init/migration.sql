-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "departments" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" SERIAL NOT NULL,
    "department_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "manager_id" INTEGER,
    "location" TEXT,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" SERIAL NOT NULL,
    "emp_no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "department_id" INTEGER,
    "team_id" INTEGER,
    "designation" TEXT,
    "location" TEXT,
    "join_date" DATE NOT NULL,
    "employment_type" TEXT NOT NULL DEFAULT 'permanent',
    "reporting_manager_id" INTEGER,
    "access_role" TEXT NOT NULL DEFAULT 'employee',
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" SERIAL NOT NULL,
    "ref" TEXT NOT NULL,
    "employee_id" INTEGER NOT NULL,
    "leave_type" TEXT NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "half_day" BOOLEAN NOT NULL DEFAULT false,
    "requested_days" DECIMAL(5,1) NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "current_step" INTEGER NOT NULL DEFAULT 1,
    "short_notice" BOOLEAN NOT NULL DEFAULT false,
    "override_by" INTEGER,
    "override_at" TIMESTAMPTZ(6),
    "proof_required" BOOLEAN NOT NULL DEFAULT false,
    "proof_received" BOOLEAN NOT NULL DEFAULT false,
    "paid_days" DECIMAL(5,1),
    "no_pay_days" DECIMAL(5,1),
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger" (
    "id" SERIAL NOT NULL,
    "employee_id" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "leave_type" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "days" DECIMAL(5,1) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'system',
    "request_id" INTEGER,
    "note" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" SERIAL NOT NULL,
    "request_id" INTEGER NOT NULL,
    "step_no" INTEGER NOT NULL,
    "approver_id" INTEGER NOT NULL,
    "decision" TEXT NOT NULL DEFAULT 'pending',
    "acted_by" INTEGER,
    "on_behalf" BOOLEAN NOT NULL DEFAULT false,
    "override" BOOLEAN NOT NULL DEFAULT false,
    "comment" TEXT,
    "decided_at" TIMESTAMPTZ(6),

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_outbox" (
    "id" SERIAL NOT NULL,
    "employee_id" INTEGER,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),

    CONSTRAINT "email_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" SERIAL NOT NULL,
    "uploaded_by" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'previewed',
    "summary" JSONB NOT NULL DEFAULT '{}',
    "payload" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" TIMESTAMPTZ(6),

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credentials" (
    "employee_id" INTEGER NOT NULL,
    "password_hash" TEXT NOT NULL,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "password_changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credentials_pkey" PRIMARY KEY ("employee_id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id_hash" TEXT NOT NULL,
    "employee_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idle_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "abs_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id_hash")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" BIGSERIAL NOT NULL,
    "identifier_hash" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "actor_id" INTEGER,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "departments_name_key" ON "departments"("name");

-- CreateIndex
CREATE UNIQUE INDEX "teams_department_id_name_key" ON "teams"("department_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "employees_emp_no_key" ON "employees"("emp_no");

-- CreateIndex
CREATE INDEX "employees_manager" ON "employees"("reporting_manager_id");

-- CreateIndex
CREATE INDEX "employees_dept_team" ON "employees"("department_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_requests_ref_key" ON "leave_requests"("ref");

-- CreateIndex
CREATE INDEX "requests_emp" ON "leave_requests"("employee_id", "status");

-- CreateIndex
CREATE INDEX "requests_dates" ON "leave_requests"("from_date", "to_date");

-- CreateIndex
CREATE INDEX "ledger_lookup" ON "ledger"("employee_id", "year", "leave_type");

-- CreateIndex
CREATE INDEX "steps_approver" ON "approval_steps"("approver_id", "decision");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_request_id_step_no_key" ON "approval_steps"("request_id", "step_no");

-- CreateIndex
CREATE INDEX "sessions_employee" ON "sessions"("employee_id");

-- CreateIndex
CREATE INDEX "login_attempts_ident" ON "login_attempts"("identifier_hash", "at");

-- CreateIndex
CREATE INDEX "login_attempts_ip" ON "login_attempts"("ip", "at");

-- CreateIndex
CREATE INDEX "audit_log_at" ON "audit_log"("at" DESC);

-- CreateIndex
CREATE INDEX "audit_log_actor" ON "audit_log"("actor_id", "at" DESC);

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_reporting_manager_id_fkey" FOREIGN KEY ("reporting_manager_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_override_by_fkey" FOREIGN KEY ("override_by") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "leave_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_approver_id_fkey" FOREIGN KEY ("approver_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_acted_by_fkey" FOREIGN KEY ("acted_by") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Constraints and indexes Prisma's schema language cannot express.
-- ---------------------------------------------------------------------------

ALTER TABLE "departments" ADD CONSTRAINT "departments_name_len" CHECK (length(name) BETWEEN 1 AND 100);
ALTER TABLE "teams" ADD CONSTRAINT "teams_name_len" CHECK (length(name) BETWEEN 1 AND 100);

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_emp_no_len" CHECK (length(emp_no) BETWEEN 1 AND 20),
  ADD CONSTRAINT "employees_name_len" CHECK (length(name) BETWEEN 1 AND 150),
  ADD CONSTRAINT "employees_email_len" CHECK (email IS NULL OR length(email) <= 254),
  ADD CONSTRAINT "employees_employment_type" CHECK (employment_type IN ('permanent','contract')),
  ADD CONSTRAINT "employees_access_role" CHECK (access_role IN ('employee','gm','hr_manager')),
  ADD CONSTRAINT "employees_not_own_manager" CHECK (reporting_manager_id IS NULL OR reporting_manager_id <> id);
CREATE UNIQUE INDEX "employees_email_uq" ON "employees" (lower(email)) WHERE email IS NOT NULL;
-- At most one GM and one HR manager.
CREATE UNIQUE INDEX "employees_one_gm" ON "employees" (access_role) WHERE access_role = 'gm';
CREATE UNIQUE INDEX "employees_one_hr" ON "employees" (access_role) WHERE access_role = 'hr_manager';

ALTER TABLE "holidays" ADD CONSTRAINT "holidays_name_len" CHECK (length(name) BETWEEN 1 AND 100);

ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_type" CHECK (leave_type IN ('annual','casual','medical')),
  ADD CONSTRAINT "leave_requests_status" CHECK (status IN ('pending','approved','rejected','cancelled')),
  ADD CONSTRAINT "leave_requests_days" CHECK (requested_days > 0),
  ADD CONSTRAINT "leave_requests_dates" CHECK (to_date >= from_date),
  ADD CONSTRAINT "leave_requests_reason_len" CHECK (reason IS NULL OR length(reason) <= 500);

ALTER TABLE "ledger"
  ADD CONSTRAINT "ledger_type" CHECK (leave_type IN ('annual','casual','medical','no_pay')),
  ADD CONSTRAINT "ledger_kind" CHECK (kind IN ('carry_forward','taken','adjustment')),
  ADD CONSTRAINT "ledger_source" CHECK (source IN ('system','workbook_2026')),
  -- days are positive; only an adjustment may be negative
  ADD CONSTRAINT "ledger_days_check" CHECK (days >= 0 OR kind = 'adjustment');

ALTER TABLE "approval_steps"
  ADD CONSTRAINT "approval_steps_decision" CHECK (decision IN ('pending','approved','rejected')),
  ADD CONSTRAINT "approval_steps_comment_len" CHECK (comment IS NULL OR length(comment) <= 500);

ALTER TABLE "import_batches"
  ADD CONSTRAINT "import_batches_status" CHECK (status IN ('previewed','applied','discarded'));

-- ---------------------------------------------------------------------------
-- Reference data and sequences
-- ---------------------------------------------------------------------------

-- ref = 'LR-' || year || '-' || lpad(nextval, 4, '0')
CREATE SEQUENCE "leave_ref_seq";

INSERT INTO "settings" (key, value) VALUES
  ('NOTICE_ANNUAL_DAYS', '3'),
  ('LONG_REQUEST_DAYS', '5'),
  ('MEDICAL_PROOF_DAYS', '2'),
  ('CARRY_FORWARD_MAX', '5'),
  ('BACKDATE_MAX_WORKING_DAYS', '3');   -- placeholder, not decided by HR

-- Row-level security, the app role and API lockdown are in the next migration.
