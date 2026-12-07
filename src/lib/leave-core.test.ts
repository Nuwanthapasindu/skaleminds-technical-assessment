import { describe, expect, it } from "vitest";
import {
  CoreError,
  approveStep,
  balance,
  buildChain,
  canAct,
  canOverride,
  cancelRequest,
  carryForward,
  entitlement,
  isShortNotice,
  isTooOld,
  noticeWorkingDays,
  rejectStep,
  settingsFromRecord,
  splitPaidAndNoPay,
  validateSubmission,
  workingDays,
  type LedgerEntry,
  type Person,
  type RequestState,
  type StepState,
} from "./leave-core";

const none = new Set<string>();
const poya = new Set(["2026-11-24"]);

const person = (
  id: number,
  empNo: string,
  name: string,
  reportingManagerId: number | null,
  accessRole: Person["accessRole"] = "employee",
  joinDate = "2019-09-28",
): Person => ({
  id,
  empNo,
  name,
  joinDate,
  employmentType: "permanent",
  reportingManagerId,
  accessRole,
  active: true,
});

// A slice of the workbook hierarchy (docs/01-Core-Logic.md chain cases).
const lalith = person(1, "EMP1001", "Lalith Senaratne", null, "gm");
const ruwan = person(2, "EMP1002", "Ruwan Jayasinghe", 1, "hr_manager");
const dilini = person(3, "EMP1003", "Dilini Perera", 1);
const kasun = person(4, "EMP1030", "Kasun Fernando", 1);
const chamika = person(5, "EMP1031", "Chamika Ranaweera", 4);
const prabath = person(6, "EMP1050", "Prabath Rathnayake", 5);
const nadeesha = person(7, "EMP1040", "Nadeesha Silva", 1);
const sunil = person(8, "EMP1041", "Sunil Dharmapala", 7);
const people = [lalith, ruwan, dilini, kasun, chamika, prabath, nadeesha, sunil];

const approverIds = (steps: { approverId: number }[]) => steps.map((s) => s.approverId);

describe("workingDays", () => {
  it("skips a holiday inside the range", () => {
    expect(workingDays("2026-11-23", "2026-11-25", poya)).toBe(2);
  });
  it("skips weekends", () => {
    expect(workingDays("2026-11-09", "2026-11-16", none)).toBe(6);
  });
  it("counts a plain week", () => {
    expect(workingDays("2026-11-25", "2026-11-27", none)).toBe(3);
  });
  it("returns 0.5 for a half day", () => {
    expect(workingDays("2026-11-16", "2026-11-16", none, true)).toBe(0.5);
  });
  it("rejects a half day over a range", () => {
    expect(() => workingDays("2026-11-16", "2026-11-17", none, true)).toThrow(CoreError);
  });
  it("rejects a half day on a holiday or weekend", () => {
    expect(() => workingDays("2026-11-24", "2026-11-24", poya, true)).toThrow(CoreError);
    expect(() => workingDays("2026-11-14", "2026-11-14", none, true)).toThrow(CoreError);
  });
  it("rejects a weekend-only request", () => {
    expect(() => workingDays("2026-11-14", "2026-11-15", none)).toThrow(/no working days/);
  });
  it("rejects reversed dates and malformed dates", () => {
    expect(() => workingDays("2026-11-17", "2026-11-16", none)).toThrow(CoreError);
    expect(() => workingDays("2026-13-01", "2026-13-02", none)).toThrow(CoreError);
    expect(() => workingDays("26-11-01", "2026-11-02", none)).toThrow(CoreError);
    expect(() => workingDays("2026-02-30", "2026-03-02", none)).toThrow(CoreError);
  });
});

describe("notice and backdating", () => {
  it("is ok with 3 working days of notice", () => {
    expect(noticeWorkingDays("2026-11-16", "2026-11-19", none)).toBe(3);
    expect(isShortNotice("annual", "2026-11-16", "2026-11-19", none)).toBe(false);
  });
  it("is short across a holiday and weekend", () => {
    expect(noticeWorkingDays("2026-11-20", "2026-11-25", poya)).toBe(2);
    expect(isShortNotice("annual", "2026-11-20", "2026-11-25", poya)).toBe(true);
  });
  it("is short on the same day", () => {
    expect(noticeWorkingDays("2026-11-17", "2026-11-17", none)).toBe(0);
    expect(isShortNotice("annual", "2026-11-17", "2026-11-17", none)).toBe(true);
  });
  it("never applies to casual or medical", () => {
    expect(isShortNotice("casual", "2026-11-17", "2026-11-17", none)).toBe(false);
    expect(isShortNotice("medical", "2026-11-17", "2026-11-17", none)).toBe(false);
  });
  it("is negative when the leave started earlier", () => {
    expect(noticeWorkingDays("2026-11-18", "2026-11-16", none)).toBe(-2);
  });
  it("honours a configured notice length", () => {
    const s = settingsFromRecord({ NOTICE_ANNUAL_DAYS: "5" });
    expect(isShortNotice("annual", "2026-11-16", "2026-11-19", none, s)).toBe(true);
  });
  it("flags leave older than the backdating limit", () => {
    // Leave Mon 2026-11-09, submitted Fri 2026-11-13: 4 working days back.
    expect(isTooOld("2026-11-13", "2026-11-09", none)).toBe(true);
    // Exactly 3 working days back is allowed.
    expect(isTooOld("2026-11-12", "2026-11-09", none)).toBe(false);
    expect(isTooOld("2026-11-09", "2026-11-16", none)).toBe(false);
  });
});

describe("entitlement", () => {
  const perm = (joinDate: string) => ({ joinDate, employmentType: "permanent" as const });
  it("joining year, EMP1072", () => {
    const e = perm("2026-03-02");
    expect(entitlement(e, "annual", 2026, "2026-11-30")).toBe(0);
    expect(entitlement(e, "casual", 2026, "2026-11-30")).toBe(4);
    expect(entitlement(e, "medical", 2026, "2026-11-30")).toBe(7);
  });
  it("joining year, EMP1114", () => {
    const e = perm("2026-08-17");
    expect(entitlement(e, "annual", 2026, "2026-11-30")).toBe(0);
    expect(entitlement(e, "casual", 2026, "2026-11-30")).toBe(1.5);
    expect(entitlement(e, "medical", 2026, "2026-11-30")).toBe(7);
  });
  it("second year by joining quarter", () => {
    const q1 = perm("2025-02-15");
    expect(entitlement(q1, "annual", 2026, "2026-11-30")).toBe(14);
    expect(entitlement(q1, "casual", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(q1, "medical", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(perm("2025-05-01"), "annual", 2026, "2026-11-30")).toBe(10);
    expect(entitlement(perm("2025-08-01"), "annual", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(perm("2025-11-03"), "annual", 2026, "2026-11-30")).toBe(4);
  });
  it("third year onwards", () => {
    const e = perm("2019-09-28");
    expect(entitlement(e, "annual", 2026, "2026-11-30")).toBe(14);
    expect(entitlement(e, "casual", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(e, "medical", 2026, "2026-11-30")).toBe(7);
  });
  it("does not count a month until the join day has passed", () => {
    expect(entitlement(perm("2026-03-15"), "casual", 2026, "2026-04-14")).toBe(0);
    expect(entitlement(perm("2026-03-15"), "casual", 2026, "2026-04-15")).toBe(0.5);
  });
  it("is zero before the join year and for no-pay", () => {
    expect(entitlement(perm("2027-01-04"), "medical", 2026, "2026-12-31")).toBe(0);
    expect(entitlement(perm("2019-09-28"), "no_pay", 2026, "2026-11-30")).toBe(0);
  });
  it("gives contract staff 7/7/7 every year", () => {
    const c = { joinDate: "2026-06-01", employmentType: "contract" as const };
    expect(entitlement(c, "annual", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(c, "casual", 2026, "2026-11-30")).toBe(7);
    expect(entitlement(c, "medical", 2026, "2026-11-30")).toBe(7);
  });
});

describe("carry-forward and balance", () => {
  it("caps at 5", () => expect(carryForward(8)).toBe(5));
  it("keeps small balances", () => expect(carryForward(2.5)).toBe(2.5));
  it("never goes negative", () => expect(carryForward(-1)).toBe(0));

  it("computes the workbook formula: entitlement + B/F - taken", () => {
    const e = { joinDate: "2019-09-28", employmentType: "permanent" as const };
    const ledger: LedgerEntry[] = [
      { year: 2026, leaveType: "annual", kind: "carry_forward", days: 2 },
      { year: 2026, leaveType: "annual", kind: "taken", days: 13.5 },
      { year: 2026, leaveType: "casual", kind: "taken", days: 6 },
      { year: 2025, leaveType: "annual", kind: "taken", days: 4 },
    ];
    expect(balance(e, "annual", 2026, "2026-11-30", ledger)).toBe(2.5);
    expect(balance(e, "casual", 2026, "2026-11-30", ledger)).toBe(1);
    expect(balance(e, "medical", 2026, "2026-11-30", ledger)).toBe(7);
  });
  it("applies adjustments and ignores carry-forward on other types", () => {
    const e = { joinDate: "2019-09-28", employmentType: "permanent" as const };
    const ledger: LedgerEntry[] = [
      { year: 2026, leaveType: "casual", kind: "carry_forward", days: 3 },
      { year: 2026, leaveType: "casual", kind: "adjustment", days: 1 },
    ];
    expect(balance(e, "casual", 2026, "2026-11-30", ledger)).toBe(8);
  });
});

describe("splitPaidAndNoPay", () => {
  it("splits the excess into no-pay", () => {
    expect(splitPaidAndNoPay(2, 1.5)).toEqual({ paidDays: 1.5, noPayDays: 0.5 });
  });
  it("pays in full when the balance allows", () => {
    expect(splitPaidAndNoPay(1, 3)).toEqual({ paidDays: 1, noPayDays: 0 });
  });
  it("treats a negative balance as zero", () => {
    expect(splitPaidAndNoPay(2, -1)).toEqual({ paidDays: 0, noPayDays: 2 });
  });
});

describe("buildChain", () => {
  it("regular employee goes to their manager only", () => {
    expect(approverIds(buildChain(prabath, 1, false, people))).toEqual([chamika.id]);
  });
  it("adds the HR manager over 5 working days", () => {
    expect(approverIds(buildChain(prabath, 6, false, people))).toEqual([chamika.id, ruwan.id]);
    expect(approverIds(buildChain(prabath, 5, false, people))).toEqual([chamika.id]);
  });
  it("manager under another manager goes to that manager", () => {
    expect(approverIds(buildChain(sunil, 1, false, people))).toEqual([nadeesha.id]);
  });
  it("manager under the GM goes to the GM", () => {
    expect(approverIds(buildChain(dilini, 1, false, people))).toEqual([lalith.id]);
  });
  it("GM goes to the HR manager, second step skipped", () => {
    expect(approverIds(buildChain(lalith, 6, false, people))).toEqual([ruwan.id]);
  });
  it("HR manager goes to the GM, second step skipped", () => {
    expect(approverIds(buildChain(ruwan, 6, false, people))).toEqual([lalith.id]);
  });
  it("short notice adds the HR manager", () => {
    expect(approverIds(buildChain(prabath, 1, true, people))).toEqual([chamika.id, ruwan.id]);
  });
  it("skips the HR step when HR is already the first approver", () => {
    const hrReport = person(9, "EMP1010", "HR Executive", ruwan.id);
    expect(approverIds(buildChain(hrReport, 6, true, [...people, hrReport]))).toEqual([ruwan.id]);
  });
  it("numbers the steps from 1", () => {
    expect(buildChain(prabath, 6, false, people).map((s) => s.stepNo)).toEqual([1, 2]);
  });
  it("fails when there is no approver", () => {
    const orphan = person(10, "EMP1999", "Orphan", null);
    expect(() => buildChain(orphan, 1, false, [orphan])).toThrow(/No approver/);
  });
});

function pendingRequest(overrides: Partial<RequestState> = {}): RequestState {
  return {
    employeeId: prabath.id,
    leaveType: "annual",
    status: "pending",
    currentStep: 1,
    shortNotice: false,
    requestedDays: 1,
    overrideBy: null,
    ...overrides,
  };
}
const step = (stepNo: number, approverId: number, extra: Partial<StepState> = {}): StepState => ({
  stepNo,
  approverId,
  decision: "pending",
  ...extra,
});

describe("canAct", () => {
  const req = pendingRequest();
  const s1 = step(1, chamika.id);
  it("allows the assigned approver", () => {
    expect(canAct(chamika, s1, req)).toEqual({ allowed: true, onBehalf: false });
  });
  it("lets the HR manager act on behalf", () => {
    expect(canAct(ruwan, s1, req)).toEqual({ allowed: true, onBehalf: true });
  });
  it("never lets the requester act on their own request", () => {
    expect(canAct(prabath, step(1, prabath.id), req).allowed).toBe(false);
    const hrReq = pendingRequest({ employeeId: ruwan.id });
    expect(canAct(ruwan, step(1, lalith.id), hrReq).allowed).toBe(false);
  });
  it("denies unrelated people and the GM acting for others", () => {
    expect(canAct(sunil, s1, req).allowed).toBe(false);
    expect(canAct(lalith, s1, req).allowed).toBe(false);
  });
  it("denies a step that is not yet its turn", () => {
    expect(canAct(ruwan, step(2, ruwan.id), req).allowed).toBe(false);
  });
  it("denies decided steps and non-pending requests", () => {
    expect(canAct(chamika, step(1, chamika.id, { decision: "approved" }), req).allowed).toBe(false);
    expect(canAct(chamika, s1, pendingRequest({ status: "approved" })).allowed).toBe(false);
  });
  it("denies inactive users", () => {
    expect(canAct({ ...chamika, active: false }, s1, req).allowed).toBe(false);
  });
});

describe("canOverride", () => {
  const req = pendingRequest();
  it("is limited to HR manager and GM", () => {
    expect(canOverride(ruwan, req)).toBe(true);
    expect(canOverride(lalith, req)).toBe(true);
    expect(canOverride(chamika, req)).toBe(false);
  });
  it("is refused on their own request", () => {
    expect(canOverride(ruwan, { employeeId: ruwan.id })).toBe(false);
  });
});

describe("state machine", () => {
  it("moves to the next step, then approves with ledger rows", () => {
    const req = pendingRequest({ requestedDays: 6 });
    const steps = [step(1, chamika.id), step(2, ruwan.id)];
    const first = approveStep(req, steps, chamika, { availableBalance: 10 });
    expect(first.status).toBe("pending");
    expect(first.currentStep).toBe(2);
    expect(first.final).toBeUndefined();

    const afterFirst: RequestState = { ...req, currentStep: 2 };
    const steps2 = [step(1, chamika.id, { decision: "approved" }), step(2, ruwan.id)];
    const last = approveStep(afterFirst, steps2, ruwan, { availableBalance: 4 });
    expect(last.status).toBe("approved");
    expect(last.final).toEqual({
      paidDays: 4,
      noPayDays: 2,
      ledger: [
        { leaveType: "annual", days: 4 },
        { leaveType: "no_pay", days: 2 },
      ],
    });
    expect(last.stepUpdate?.onBehalf).toBe(false);
  });

  it("omits zero-day ledger rows", () => {
    const res = approveStep(pendingRequest(), [step(1, chamika.id)], chamika, { availableBalance: 5 });
    expect(res.final?.ledger).toEqual([{ leaveType: "annual", days: 1 }]);
    const none = approveStep(pendingRequest(), [step(1, chamika.id)], chamika, { availableBalance: 0 });
    expect(none.final?.ledger).toEqual([{ leaveType: "no_pay", days: 1 }]);
  });

  it("records on-behalf approvals", () => {
    const res = approveStep(pendingRequest(), [step(1, chamika.id)], ruwan, { availableBalance: 5 });
    expect(res.stepUpdate).toMatchObject({ actedBy: ruwan.id, onBehalf: true });
  });

  it("refuses final approval of short notice without an override", () => {
    const req = pendingRequest({ shortNotice: true });
    const steps = [step(1, chamika.id), step(2, ruwan.id)];
    const mid = approveStep(req, steps, chamika, { availableBalance: 5 });
    expect(mid.status).toBe("pending");
    const atHr: RequestState = { ...req, currentStep: 2 };
    expect(() =>
      approveStep(atHr, [step(1, chamika.id, { decision: "approved" }), step(2, ruwan.id)], ruwan, {
        availableBalance: 5,
      }),
    ).toThrow(/override/i);
  });

  it("approves short notice when HR ticks override", () => {
    const req: RequestState = pendingRequest({ shortNotice: true, currentStep: 2 });
    const res = approveStep(
      req,
      [step(1, chamika.id, { decision: "approved" }), step(2, ruwan.id)],
      ruwan,
      { override: true, availableBalance: 5 },
    );
    expect(res.status).toBe("approved");
    expect(res.overrideBy).toBe(ruwan.id);
    expect(res.stepUpdate?.override).toBe(true);
  });

  it("refuses override by a regular manager", () => {
    expect(() =>
      approveStep(pendingRequest({ shortNotice: true }), [step(1, chamika.id)], chamika, {
        override: true,
        availableBalance: 5,
      }),
    ).toThrow(CoreError);
  });

  it("refuses override on the actor's own request", () => {
    const req = pendingRequest({ employeeId: ruwan.id, shortNotice: true });
    expect(() =>
      approveStep(req, [step(1, lalith.id)], ruwan, { override: true, availableBalance: 5 }),
    ).toThrow(CoreError);
  });

  it("rejects at any step, ending the request", () => {
    const res = rejectStep(pendingRequest(), [step(1, chamika.id), step(2, ruwan.id)], chamika);
    expect(res.status).toBe("rejected");
    expect(res.stepUpdate?.decision).toBe("rejected");
  });

  it("does not let a stranger reject", () => {
    expect(() => rejectStep(pendingRequest(), [step(1, chamika.id)], sunil)).toThrow(CoreError);
  });

  it("lets the requester cancel while pending only", () => {
    expect(cancelRequest(pendingRequest(), prabath).status).toBe("cancelled");
    expect(() => cancelRequest(pendingRequest({ status: "approved" }), prabath)).toThrow(/cannot be cancelled/);
    expect(() => cancelRequest(pendingRequest({ status: "rejected" }), prabath)).toThrow(CoreError);
    expect(() => cancelRequest(pendingRequest(), chamika)).toThrow(CoreError);
  });

  it("does nothing on decided requests", () => {
    expect(() =>
      approveStep(pendingRequest({ status: "approved" }), [step(1, chamika.id)], chamika, {
        availableBalance: 5,
      }),
    ).toThrow(/already approved/);
  });
});

describe("validateSubmission", () => {
  const base = {
    requester: prabath,
    halfDay: false,
    holidays: poya,
    people,
  };
  it("accepts a normal annual request", () => {
    const r = validateSubmission({
      ...base,
      leaveType: "annual",
      fromDate: "2026-11-19",
      toDate: "2026-11-19",
      submitDate: "2026-11-16",
    });
    expect(r).toMatchObject({ requestedDays: 1, shortNotice: false, proofRequired: false, year: 2026 });
    expect(approverIds(r.steps)).toEqual([chamika.id]);
  });
  it("stores short notice and adds the HR step instead of rejecting", () => {
    const r = validateSubmission({
      ...base,
      leaveType: "annual",
      fromDate: "2026-11-17",
      toDate: "2026-11-17",
      submitDate: "2026-11-17",
    });
    expect(r.shortNotice).toBe(true);
    expect(approverIds(r.steps)).toEqual([chamika.id, ruwan.id]);
  });
  it("flags medical proof only above 2 working days", () => {
    const med = (to: string) =>
      validateSubmission({
        ...base,
        leaveType: "medical",
        fromDate: "2026-11-16",
        toDate: to,
        submitDate: "2026-11-16",
      });
    expect(med("2026-11-17").proofRequired).toBe(false);
    expect(med("2026-11-18").proofRequired).toBe(true);
  });
  it("rejects no-pay requests and unknown types", () => {
    for (const leaveType of ["no_pay", "sabbatical", ""]) {
      expect(() =>
        validateSubmission({
          ...base,
          leaveType,
          fromDate: "2026-11-19",
          toDate: "2026-11-19",
          submitDate: "2026-11-16",
        }),
      ).toThrow(/annual, casual or medical/);
    }
  });
  it("rejects inactive requesters and over-old backdating", () => {
    expect(() =>
      validateSubmission({
        ...base,
        requester: { ...prabath, active: false },
        leaveType: "casual",
        fromDate: "2026-11-19",
        toDate: "2026-11-19",
        submitDate: "2026-11-16",
      }),
    ).toThrow(/not active/);
    expect(() =>
      validateSubmission({
        ...base,
        leaveType: "casual",
        fromDate: "2026-11-02",
        toDate: "2026-11-02",
        submitDate: "2026-11-16",
      }),
    ).toThrow(/working days after it starts/);
  });
  it("charges a year-end spanning request to the first day's year", () => {
    const r = validateSubmission({
      ...base,
      leaveType: "annual",
      fromDate: "2026-12-30",
      toDate: "2027-01-05",
      submitDate: "2026-12-01",
    });
    expect(r.year).toBe(2026);
  });
});

describe("settingsFromRecord", () => {
  it("falls back to defaults for missing or invalid values", () => {
    const s = settingsFromRecord({ LONG_REQUEST_DAYS: "abc", CARRY_FORWARD_MAX: "-1", BACKDATE_MAX_WORKING_DAYS: "7" });
    expect(s.longRequestDays).toBe(5);
    expect(s.carryForwardMax).toBe(5);
    expect(s.backdateMaxWorkingDays).toBe(7);
  });
});
