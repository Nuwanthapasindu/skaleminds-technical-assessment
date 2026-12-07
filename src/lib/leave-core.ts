/**
 * Leave rules engine (Part A of the plan, docs/01-Core-Logic.md).
 *
 * Pure TypeScript: no database, no Next.js, no clock. Every date is a
 * "YYYY-MM-DD" string and all date math uses UTC parts only, so results never
 * depend on the server's timezone. Callers pass "today" in.
 */

// ---------------------------------------------------------------------------
// Types and constants
// ---------------------------------------------------------------------------

export const LEAVE_TYPES = ["annual", "casual", "medical", "no_pay"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

/** Leave types an employee may request directly (no-pay is automatic only). */
export const REQUESTABLE_LEAVE_TYPES = ["annual", "casual", "medical"] as const;
export type RequestableLeaveType = (typeof REQUESTABLE_LEAVE_TYPES)[number];

export type EmploymentType = "permanent" | "contract";
export type AccessRole = "employee" | "gm" | "hr_manager";
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export type Decision = "pending" | "approved" | "rejected";

export interface Settings {
  /** Working days of notice required for annual leave. */
  noticeAnnualDays: number;
  /** A request of MORE than this many working days needs a second approver. */
  longRequestDays: number;
  /** A medical request of MORE than this many working days needs proof. */
  medicalProofDays: number;
  carryForwardMax: number;
  /** Placeholder, not decided by HR. */
  backdateMaxWorkingDays: number;
}

export const DEFAULT_SETTINGS: Settings = {
  noticeAnnualDays: 3,
  longRequestDays: 5,
  medicalProofDays: 2,
  carryForwardMax: 5,
  backdateMaxWorkingDays: 3,
};

/** Map rows of the `settings` table (key -> text) onto Settings, with defaults. */
export function settingsFromRecord(record: Record<string, string | undefined>): Settings {
  const num = (key: string, fallback: number) => {
    const raw = record[key];
    if (raw === undefined) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    noticeAnnualDays: num("NOTICE_ANNUAL_DAYS", DEFAULT_SETTINGS.noticeAnnualDays),
    longRequestDays: num("LONG_REQUEST_DAYS", DEFAULT_SETTINGS.longRequestDays),
    medicalProofDays: num("MEDICAL_PROOF_DAYS", DEFAULT_SETTINGS.medicalProofDays),
    carryForwardMax: num("CARRY_FORWARD_MAX", DEFAULT_SETTINGS.carryForwardMax),
    backdateMaxWorkingDays: num("BACKDATE_MAX_WORKING_DAYS", DEFAULT_SETTINGS.backdateMaxWorkingDays),
  };
}

export type CoreErrorCode =
  | "invalid_date"
  | "date_order"
  | "no_working_days"
  | "half_day_range"
  | "half_day_not_working"
  | "inactive_requester"
  | "invalid_leave_type"
  | "too_old"
  | "no_approver"
  | "not_pending"
  | "not_authorized"
  | "override_not_allowed"
  | "override_required"
  | "cannot_cancel";

export class CoreError extends Error {
  constructor(
    public readonly code: CoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CoreError";
  }
}

export interface Person {
  id: number;
  empNo: string;
  name: string;
  joinDate: string;
  employmentType: EmploymentType;
  reportingManagerId: number | null;
  accessRole: AccessRole;
  active: boolean;
}

export interface LedgerEntry {
  year: number;
  leaveType: LeaveType;
  kind: "carry_forward" | "taken" | "adjustment";
  /** Always positive; the sign comes from `kind`. */
  days: number;
}

// ---------------------------------------------------------------------------
// Date helpers (UTC only)
// ---------------------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface YMD {
  y: number;
  m: number;
  d: number;
}

export function parseDate(value: string): YMD {
  const match = DATE_RE.exec(value);
  if (!match) throw new CoreError("invalid_date", `Invalid date "${value}", expected YYYY-MM-DD`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) {
    throw new CoreError("invalid_date", `Invalid calendar date "${value}"`);
  }
  return { y, m, d };
}

export function isValidDate(value: string): boolean {
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
}

function toUtcMs(value: string): number {
  const { y, m, d } = parseDate(value);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
  const t = new Date(ms);
  const y = String(t.getUTCFullYear()).padStart(4, "0");
  const m = String(t.getUTCMonth() + 1).padStart(2, "0");
  const d = String(t.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const DAY_MS = 86_400_000;

export function addDays(value: string, days: number): string {
  return fromUtcMs(toUtcMs(value) + days * DAY_MS);
}

/** Monday to Friday, using UTC getters. */
export function isWeekday(value: string): boolean {
  const dow = new Date(toUtcMs(value)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

export function isWorkingDay(value: string, holidays: ReadonlySet<string>): boolean {
  return isWeekday(value) && !holidays.has(value);
}

/** Working days in the half-open range [from, to). */
function countWorkingDaysHalfOpen(from: string, to: string, holidays: ReadonlySet<string>): number {
  let count = 0;
  const end = toUtcMs(to);
  for (let ms = toUtcMs(from); ms < end; ms += DAY_MS) {
    if (isWorkingDay(fromUtcMs(ms), holidays)) count += 1;
  }
  return count;
}

// ---------------------------------------------------------------------------
// 1. Working days
// ---------------------------------------------------------------------------

export function workingDays(
  fromDate: string,
  toDate: string,
  holidays: ReadonlySet<string>,
  halfDay = false,
): number {
  const from = toUtcMs(fromDate);
  const to = toUtcMs(toDate);
  if (to < from) throw new CoreError("date_order", "The end date is before the start date");

  if (halfDay) {
    if (fromDate !== toDate) {
      throw new CoreError("half_day_range", "A half day can only be taken on a single day");
    }
    if (!isWorkingDay(fromDate, holidays)) {
      throw new CoreError("half_day_not_working", "A half day must fall on a working day");
    }
    return 0.5;
  }

  let count = 0;
  for (let ms = from; ms <= to; ms += DAY_MS) {
    if (isWorkingDay(fromUtcMs(ms), holidays)) count += 1;
  }
  if (count === 0) throw new CoreError("no_working_days", "The request covers no working days");
  return count;
}

// ---------------------------------------------------------------------------
// 2. Notice and backdating
// ---------------------------------------------------------------------------

/**
 * Working days from submitDate up to, but not including, fromDate.
 * Zero when they are the same day; negative (minus the working days in
 * [fromDate, submitDate)) when the leave starts before submission.
 */
export function noticeWorkingDays(
  submitDate: string,
  fromDate: string,
  holidays: ReadonlySet<string>,
): number {
  const submit = toUtcMs(submitDate);
  const from = toUtcMs(fromDate);
  if (from > submit) return countWorkingDaysHalfOpen(submitDate, fromDate, holidays);
  if (from === submit) return 0;
  return -countWorkingDaysHalfOpen(fromDate, submitDate, holidays);
}

export function isShortNotice(
  leaveType: LeaveType,
  submitDate: string,
  fromDate: string,
  holidays: ReadonlySet<string>,
  settings: Settings = DEFAULT_SETTINGS,
): boolean {
  if (leaveType !== "annual") return false;
  return noticeWorkingDays(submitDate, fromDate, holidays) < settings.noticeAnnualDays;
}

/** True when the leave started more than the allowed working days before submission. */
export function isTooOld(
  submitDate: string,
  fromDate: string,
  holidays: ReadonlySet<string>,
  settings: Settings = DEFAULT_SETTINGS,
): boolean {
  if (toUtcMs(fromDate) >= toUtcMs(submitDate)) return false;
  return countWorkingDaysHalfOpen(fromDate, submitDate, holidays) > settings.backdateMaxWorkingDays;
}

// ---------------------------------------------------------------------------
// 3. Entitlement
// ---------------------------------------------------------------------------

function completedMonths(joinDate: string, asOf: string): number {
  const j = parseDate(joinDate);
  const a = parseDate(asOf);
  let months = (a.y - j.y) * 12 + (a.m - j.m);
  if (a.d < j.d) months -= 1;
  return Math.max(months, 0);
}

function secondYearAnnual(joinMonth: number): number {
  if (joinMonth <= 3) return 14;
  if (joinMonth <= 6) return 10;
  if (joinMonth <= 9) return 7;
  return 4;
}

/**
 * Yearly entitlement computed from rules (not stored). `asOfDate` only matters
 * for the casual leave a new joiner has accrued so far in their joining year.
 */
export function entitlement(
  employee: Pick<Person, "joinDate" | "employmentType">,
  leaveType: LeaveType,
  year: number,
  asOfDate: string,
): number {
  if (leaveType === "no_pay") return 0;

  const join = parseDate(employee.joinDate);
  if (year < join.y) return 0;

  if (employee.employmentType === "contract") return 7;

  if (year === join.y) {
    if (leaveType === "annual") return 0;
    if (leaveType === "medical") return 7;
    // casual: 0.5 per completed month, never counting past the end of the year
    const yearEnd = `${String(year).padStart(4, "0")}-12-31`;
    const effective = toUtcMs(asOfDate) > toUtcMs(yearEnd) ? yearEnd : asOfDate;
    return 0.5 * completedMonths(employee.joinDate, effective);
  }

  if (year === join.y + 1) {
    if (leaveType === "annual") return secondYearAnnual(join.m);
    return 7;
  }

  return leaveType === "annual" ? 14 : 7;
}

// ---------------------------------------------------------------------------
// 4. Carry-forward and balance
// ---------------------------------------------------------------------------

/** Annual leave only, permanent staff only (the caller applies the latter). */
export function carryForward(
  previousYearAnnualBalance: number,
  settings: Settings = DEFAULT_SETTINGS,
): number {
  return Math.min(Math.max(previousYearAnnualBalance, 0), settings.carryForwardMax);
}

export function balance(
  employee: Pick<Person, "joinDate" | "employmentType">,
  leaveType: LeaveType,
  year: number,
  asOfDate: string,
  ledger: readonly LedgerEntry[],
): number {
  let total = entitlement(employee, leaveType, year, asOfDate);
  for (const e of ledger) {
    if (e.year !== year || e.leaveType !== leaveType) continue;
    if (e.kind === "carry_forward") {
      if (leaveType === "annual") total += e.days;
    } else if (e.kind === "adjustment") {
      total += e.days;
    } else {
      total -= e.days;
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// 5. No-pay split
// ---------------------------------------------------------------------------

export function splitPaidAndNoPay(
  requestedDays: number,
  availableBalance: number,
): { paidDays: number; noPayDays: number } {
  const paidDays = Math.min(requestedDays, Math.max(availableBalance, 0));
  return { paidDays, noPayDays: requestedDays - paidDays };
}

// ---------------------------------------------------------------------------
// 6-7. Roles and approval chain
// ---------------------------------------------------------------------------

export function findGm(people: readonly Person[]): Person | undefined {
  return people.find((p) => p.accessRole === "gm" && p.active);
}

export function findHrManager(people: readonly Person[]): Person | undefined {
  return people.find((p) => p.accessRole === "hr_manager" && p.active);
}

export interface ChainStep {
  stepNo: number;
  approverId: number;
}

export function buildChain(
  requester: Person,
  requestedDays: number,
  shortNotice: boolean,
  people: readonly Person[],
  settings: Settings = DEFAULT_SETTINGS,
): ChainStep[] {
  const hr = findHrManager(people);
  const gm = findGm(people);

  let firstId: number | null = requester.reportingManagerId;
  if (firstId === null) {
    // The GM has no manager and goes to HR; an HR manager without a recorded
    // manager goes to the GM; anyone else (data gap) falls back to HR.
    if (requester.accessRole === "hr_manager") firstId = gm?.id ?? null;
    else firstId = hr?.id ?? null;
  }
  if (firstId === null || firstId === requester.id) {
    throw new CoreError("no_approver", "No approver is available for this request");
  }

  const needsSecond = requestedDays > settings.longRequestDays;
  const needsOverride = shortNotice;
  const secondActor = requester.accessRole === "hr_manager" ? gm : hr;

  const steps: ChainStep[] = [{ stepNo: 1, approverId: firstId }];
  if (
    (needsSecond || needsOverride) &&
    secondActor &&
    secondActor.id !== firstId &&
    secondActor.id !== requester.id
  ) {
    steps.push({ stepNo: 2, approverId: secondActor.id });
  }
  return steps;
}

// ---------------------------------------------------------------------------
// 8. Who can act on a step
// ---------------------------------------------------------------------------

export interface RequestState {
  employeeId: number;
  leaveType: RequestableLeaveType;
  status: RequestStatus;
  currentStep: number;
  shortNotice: boolean;
  requestedDays: number;
  /** Employee id of whoever recorded an override, if any. */
  overrideBy: number | null;
}

export interface StepState {
  stepNo: number;
  approverId: number;
  decision: Decision;
  override?: boolean;
}

export interface ActorRef {
  id: number;
  accessRole: AccessRole;
  active?: boolean;
}

export interface CanActResult {
  allowed: boolean;
  /** True when the HR manager acts for someone else (absent approver). */
  onBehalf: boolean;
}

export function canAct(user: ActorRef, step: StepState, request: RequestState): CanActResult {
  const denied: CanActResult = { allowed: false, onBehalf: false };
  if (user.active === false) return denied;
  if (request.status !== "pending") return denied;
  if (step.decision !== "pending") return denied;
  if (step.stepNo !== request.currentStep) return denied;
  if (user.id === request.employeeId) return denied;

  if (user.id === step.approverId) return { allowed: true, onBehalf: false };
  if (user.accessRole === "hr_manager") return { allowed: true, onBehalf: true };
  return denied;
}

/** Only the HR manager or the GM, and never on their own request. */
export function canOverride(user: ActorRef, request: Pick<RequestState, "employeeId">): boolean {
  return (
    (user.accessRole === "hr_manager" || user.accessRole === "gm") &&
    user.id !== request.employeeId &&
    user.active !== false
  );
}

// ---------------------------------------------------------------------------
// 9. State machine
// ---------------------------------------------------------------------------

export interface StepUpdate {
  stepNo: number;
  decision: "approved" | "rejected";
  actedBy: number;
  onBehalf: boolean;
  override: boolean;
}

export interface FinalApproval {
  paidDays: number;
  noPayDays: number;
  /** Ledger rows to write, always positive days. */
  ledger: Array<{ leaveType: LeaveType; days: number }>;
}

export interface TransitionResult {
  status: RequestStatus;
  currentStep: number;
  overrideBy: number | null;
  stepUpdate?: StepUpdate;
  final?: FinalApproval;
}

function findCurrentStep(request: RequestState, steps: readonly StepState[]): StepState {
  if (request.status !== "pending") {
    throw new CoreError("not_pending", `The request is already ${request.status}`);
  }
  const step = steps.find((s) => s.stepNo === request.currentStep);
  if (!step) throw new CoreError("not_pending", "The request has no step waiting for a decision");
  return step;
}

export interface ApproveOptions {
  override?: boolean;
  /** Balance available for the request's type and year (used on the last step). */
  availableBalance: number;
}

export function approveStep(
  request: RequestState,
  steps: readonly StepState[],
  actor: ActorRef,
  options: ApproveOptions,
): TransitionResult {
  const step = findCurrentStep(request, steps);
  const verdict = canAct(actor, step, request);
  if (!verdict.allowed) {
    throw new CoreError("not_authorized", "You cannot decide this step");
  }

  const wantsOverride = options.override === true;
  if (wantsOverride && !canOverride(actor, request)) {
    throw new CoreError(
      "override_not_allowed",
      "Only the HR manager or the GM can override the notice rule, and not on their own request",
    );
  }

  const overrideBy = wantsOverride ? actor.id : request.overrideBy;
  const stepUpdate: StepUpdate = {
    stepNo: step.stepNo,
    decision: "approved",
    actedBy: actor.id,
    onBehalf: verdict.onBehalf,
    override: wantsOverride,
  };

  const lastStepNo = Math.max(...steps.map((s) => s.stepNo));
  if (step.stepNo < lastStepNo) {
    return { status: "pending", currentStep: step.stepNo + 1, overrideBy, stepUpdate };
  }

  // Final approval.
  const overrideRecorded =
    overrideBy !== null || steps.some((s) => s.override === true) || wantsOverride;
  if (request.shortNotice && !overrideRecorded) {
    throw new CoreError(
      "override_required",
      "This short-notice annual leave needs an override by the HR manager or the GM",
    );
  }

  const { paidDays, noPayDays } = splitPaidAndNoPay(request.requestedDays, options.availableBalance);
  const ledger: FinalApproval["ledger"] = [];
  if (paidDays > 0) ledger.push({ leaveType: request.leaveType, days: paidDays });
  if (noPayDays > 0) ledger.push({ leaveType: "no_pay", days: noPayDays });

  return {
    status: "approved",
    currentStep: step.stepNo,
    overrideBy,
    stepUpdate,
    final: { paidDays, noPayDays, ledger },
  };
}

export function rejectStep(
  request: RequestState,
  steps: readonly StepState[],
  actor: ActorRef,
): TransitionResult {
  const step = findCurrentStep(request, steps);
  const verdict = canAct(actor, step, request);
  if (!verdict.allowed) throw new CoreError("not_authorized", "You cannot decide this step");
  return {
    status: "rejected",
    currentStep: step.stepNo,
    overrideBy: request.overrideBy,
    stepUpdate: {
      stepNo: step.stepNo,
      decision: "rejected",
      actedBy: actor.id,
      onBehalf: verdict.onBehalf,
      override: false,
    },
  };
}

export function cancelRequest(request: RequestState, actor: ActorRef): TransitionResult {
  if (request.status !== "pending") {
    throw new CoreError("cannot_cancel", `A ${request.status} request cannot be cancelled`);
  }
  if (actor.id !== request.employeeId) {
    throw new CoreError("not_authorized", "Only the requester can cancel a request");
  }
  return { status: "cancelled", currentStep: request.currentStep, overrideBy: request.overrideBy };
}

// ---------------------------------------------------------------------------
// 10. Submission validation
// ---------------------------------------------------------------------------

export interface SubmissionInput {
  requester: Person;
  leaveType: string;
  fromDate: string;
  toDate: string;
  halfDay: boolean;
  /** Today in Asia/Colombo, supplied by the caller. */
  submitDate: string;
  holidays: ReadonlySet<string>;
  people: readonly Person[];
  settings?: Settings;
}

export interface SubmissionResult {
  leaveType: RequestableLeaveType;
  requestedDays: number;
  shortNotice: boolean;
  proofRequired: boolean;
  /** Year the days are charged to: the year of the first leave day. */
  year: number;
  steps: ChainStep[];
}

export function isRequestableLeaveType(value: string): value is RequestableLeaveType {
  return (REQUESTABLE_LEAVE_TYPES as readonly string[]).includes(value);
}

export function validateSubmission(input: SubmissionInput): SubmissionResult {
  const settings = input.settings ?? DEFAULT_SETTINGS;

  if (!input.requester.active) {
    throw new CoreError("inactive_requester", "The requester is not active");
  }
  if (!isRequestableLeaveType(input.leaveType)) {
    throw new CoreError("invalid_leave_type", "Choose annual, casual or medical leave");
  }
  const leaveType = input.leaveType;

  const requestedDays = workingDays(input.fromDate, input.toDate, input.holidays, input.halfDay);

  if (isTooOld(input.submitDate, input.fromDate, input.holidays, settings)) {
    throw new CoreError(
      "too_old",
      `Leave can be requested at most ${settings.backdateMaxWorkingDays} working days after it starts`,
    );
  }

  const shortNotice = isShortNotice(
    leaveType,
    input.submitDate,
    input.fromDate,
    input.holidays,
    settings,
  );
  const proofRequired = leaveType === "medical" && requestedDays > settings.medicalProofDays;
  const steps = buildChain(input.requester, requestedDays, shortNotice, input.people, settings);

  return {
    leaveType,
    requestedDays,
    shortNotice,
    proofRequired,
    year: parseDate(input.fromDate).y,
    steps,
  };
}
