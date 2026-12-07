# Employee Leave Management System - Plan

As of 2026-12-07. Company: ABC Technologies.

> **Note for the implementing agent:** Everything outside the "Open questions" section is a confirmed rule from the HR requirements Q&A, except where marked "Proposed" or "to confirm". Do not guess answers to open questions. Make them configurable settings where possible and ask the product owner.

## Overview

The system replaces the HR manager's Excel workbook and approval emails with one web app where staff request leave, approvers decide, and every employee sees their own balance. It covers 150 staff: 130 permanent and 20 contract.

It fixes three problems:

- **Hidden balances.** Employees cannot see how much leave they have left. The system shows each person their own balance by leave type.
- **Manual tracking.** HR keys leave into the workbook by hand from approval emails, and contract staff are kept in a separate file.
- **No view of pending work.** Approvals live in email. Five November 2026 requests were still pending after their leave dates had passed.

In scope: leave requests, approvals, balances, holidays, email reminders, HR administration and reports. Payroll integration and shift planning are not covered unless HR asks for them.

## Roles and permissions

Four roles cover everyone. A reporting manager is not a separate account type: anyone with direct reports gets the approver screens, and the employee record's reporting manager field decides who approves what.

| Role | Who | Can do |
| --- | --- | --- |
| Employee | All 150 staff | Request leave (full or half days), see own balances and history, cancel own requests while pending |
| Reporting manager | The 12 managers with direct reports | Approve or reject requests from direct reports, see their team's requests |
| General manager | 1 person, with 7 direct reports | Approve leave of the 7 managers who report to the GM, and of the HR manager; override the 3-working-day notice rule for annual leave |
| HR manager | 1 person | Second approver on requests over 5 working days, approve the GM's leave, approve on behalf of an absent approver, manage employee records, holidays and entitlements, adjust balances, override the 3-working-day notice rule for annual leave, run reports |

## Leave policy rules

Permanent staff get 14 annual, 7 casual and 7 medical days per calendar year, plus unlimited no-pay leave. Contract staff differ only in annual leave and carry-forward.

| Leave type | Permanent staff | Contract staff |
| --- | --- | --- |
| Annual | 14 days | 7 days |
| Casual | 7 days | 7 days |
| Medical | 7 days | 7 days |
| Carry-forward | Up to 5 annual days, to be used before 31 March | None |
| No-pay | Any excess over a balance becomes no-pay automatically | Same |

Contract-staff values are the product owner's answer read as "7 annual, other leaves the same, no carry-forward". Confirm before building (see open questions).

New permanent joiners build up their entitlement in stages:

| Leave type | Joining year | Second year | Third year onwards |
| --- | --- | --- | --- |
| Annual | None | By joining quarter: Q1 14, Q2 10, Q3 7, Q4 4 | 14 |
| Casual | 0.5 day per month worked | 7 | 7 |
| Medical | 7 | 7 | 7 |

Common rules:

- The leave year is the calendar year, and balances reset on 1 January.
- The working week is Monday to Friday. HR maintains public holidays in the system, for example Il Poya on 24 November 2026.
- Requests can be for full days or half days (0.5 day).
- At year end, carry-forward is the lower of the unused annual balance and 5 days.
- **Annual leave notice.** Annual leave must be requested at least 3 working days before the first day of leave. Only the HR manager or the GM can override this rule, and only for a specific request.

## Approval workflow

Every request goes to the requester's reporting manager. A request of more than 5 working days (6 or more) also needs the HR manager as a second approver. Both 6-day requests in the November log followed this pattern.

| Requester | First approver | Second approver (over 5 working days) |
| --- | --- | --- |
| Any employee | Their reporting manager | HR manager |
| A manager who reports to another manager (Area Sales, Warehouse, Logistics, Call Centre) | That manager | HR manager |
| A manager who reports to the GM | GM | HR manager |
| HR manager | GM | Not decided |
| GM | HR manager | Not decided |

```mermaid
flowchart TD
    A[Employee submits request<br/>full or half days] --> B[System counts working days<br/>excess over balance = no-pay]
    B --> C[Reporting manager<br/>approves or rejects]
    C -- reject --> R[Rejected at either step<br/>employee notified by email]
    C -- approve --> D{Over 5 working days?}
    D -- yes --> E[HR manager approves<br/>second step]
    D -- no --> F[Approved<br/>balance deducted, email sent]
    E -- reject --> R
    E -- approve --> F
```

A rejection at either step ends the request; approval at the last required step deducts the balance.

- If an approver is away, the HR manager can approve on their behalf.
- If the GM is away, the HR manager's own request waits for the GM.
- The employee can cancel only while the request is pending.

An annual leave request with less than 3 working days' notice needs an override from the HR manager or the GM, in addition to the approvals above (see Request lifecycle).

## Request lifecycle

A request moves from Pending through one or two approval steps to Approved, Rejected or Cancelled, and the balance changes only on final approval. The workbook also deducts approved leave only.

- **Submitting.** The employee picks the leave type, dates, full or half day, and a reason. The system counts working days, skipping weekends and HR's holidays.
- **Notice rule.** An annual leave request must be submitted at least 3 working days before the first day of leave. A request with less notice needs an override by the HR manager or the GM, and no one else can override. How the override is applied is an open question below.
- **Balance check.** The employee sees the remaining balance before submitting. Days beyond it are split off as no-pay, and the approver sees the split.
- **Medical proof.** A medical request of more than 2 days needs proof.
- **Backdating.** An employee can apply for leave that has already started, within a set number of days, and it follows the normal approval. For annual leave this is a short-notice request and needs the override. In November, 6 of 40 requests were sent on the first day of leave.
- **Cancelling.** An employee can cancel only while the request is pending.
- **Rejection.** The approver can add a comment, which the employee receives by email. The current log has no rejection reason.

## Notifications and the 10 AM reminder

Email is the only channel. Each approver gets a reminder at 10:00 on every working day listing what is waiting for them.

- **When:** 10:00 Sri Lanka time, Monday to Friday, skipping public holidays in HR's calendar.
- **Who:** every approver with at least one pending request. Nobody gets an email on a day with nothing pending.
- **What:** the full list of pending requests, with employee, dates and days, and a link to each.
- **Second step:** requests waiting for the HR manager appear in the HR manager's list.

Proposed, to confirm: an email to the approver when a request is submitted, and an email to the employee when it is approved or rejected.

## Data model

The core idea is a balance ledger: a balance is the sum of dated entries, so every number can be traced and re-checked against the workbook.

| Entity | Key fields | Notes |
| --- | --- | --- |
| Employee | Emp no, name, email, department, team, designation, location, join date, permanent or contract, reporting manager, access role, active flag | The reporting manager field drives approval routing |
| Leave type | Annual, casual, medical, no-pay | |
| Entitlement rule | Leave type, employment type, joining-year rule, second-year rule, yearly amount | Keeps the quarter table and accrual as data, so a policy change needs no code change |
| Balance ledger entry | Employee, year, leave type, kind (grant, accrual, carry-forward, taken, lapse, adjustment), days, reference, entered by, date | Gives the audit trail |
| Leave request | Ref, employee, leave type, from, to, half-day flag, working days, no-pay days, reason, status, submitted at, proof received, notice override by, override date | |
| Approval step | Request, step number, approver, decision, comment, decided at, acted on behalf of | One or two per request |
| Holiday | Date, name | Maintained by HR |
| Reminder log | Date, approver, requests listed | Shows what each 10:00 email contained |

## Screens and features per role

| Role | Screens |
| --- | --- |
| Employee | My balances (annual, casual, medical, no-pay taken, carry-forward with its 31 March deadline), new request, my requests with status and a cancel button while pending |
| Reporting manager | Pending approvals, decision history for direct reports |
| General manager | Pending approvals for the 7 managers who report to the GM and for the HR manager, override of short-notice annual leave |
| HR manager | Second-step and on-behalf approvals, employee records and reporting lines, holiday calendar, entitlement adjustments, year-end carry-forward run, import from Excel, override of short-notice annual leave, reports |

Reports for HR: balances by employee and department, leave taken per month, no-pay days per month, and requests still pending.

## Migration from the Excel workbook

The workbook (Leave Balances 2026, as at 30 November 2026) holds enough to load every permanent employee and their balances. Its sheets are Leave Balances (130 permanent staff), Departments (13 managers including the GM) and Leave Log Nov 2026 (40 requests). Migration runs in six steps:

1. Load the 130 permanent employees from the Leave Balances sheet. Check each reporting line against the Departments sheet.
2. Load the 20 contract staff once their file is provided.
3. Build each person's opening ledger from the 2026 entitlement, the carry-forward from 2025, leave taken per type and no-pay taken.
4. Recompute every balance and compare it with the workbook's formulas. Any difference is explained before go-live.
5. Import the November 2026 log (40 requests: 31 approved, 4 rejected, 5 pending) as history. Earlier months are not in the file, so their effect lives in the taken totals.
6. Settle the 5 stale pending requests with HR before go-live.

Workbook columns on the Leave Balances sheet: Emp No, Employee Name, Department, Team, Designation, Reporting Manager, Location, Join Date, Annual Entitlement, Annual B/F from 2025, Annual Taken, Annual Balance, Casual Entitlement, Casual Taken, Casual Balance, Medical Entitlement, Medical Taken, Medical Balance, No-pay Taken, Remarks. The three balance columns are formulas (entitlement + B/F - taken for annual; entitlement - taken for casual and medical).

At year end the system runs the carry-forward: the lower of the unused annual balance and 5 days, usable until 31 March.

## Phased delivery plan

Delivery runs in five phases, each ending at a gate that HR can check.

1. **Confirm the rules.** Close the open questions below and receive the contract staff file. Gate: HR signs off the rules.
2. **Core build.** Employee records, entitlement rules, balance ledger, request and approval flow. Gate: a test request follows each route in the approval table.
3. **Email and HR tools.** Approver and employee emails, the 10:00 reminder, HR screens and reports. Gate: a reminder arrives at 10:00 with the right list.
4. **Migration dry run.** Import the workbook and reconcile every balance. Gate: no unexplained differences.
5. **Pilot, then go-live.** HR plus one or two departments first, then everyone.

Timing: balances reset on 1 January 2027, so the cleanest cut-over is the year boundary using final 2026 balances. That leaves about three weeks from 7 December 2026. The alternative is a January pilot, with HR setting carry-forward by hand until the system runs it.

## Open questions and data issues

These decisions are still open; each one is needed before the related part is built.

- [ ] **Backdating limit.** How many working days back can an employee apply?
- [ ] **Notice rule counting.** Is the 3 working days counted from the day the request is submitted to the first day of leave (the way the November check below was done)? Does it apply to half-day annual leave too?
- [ ] **Override mechanism.** Does the HR manager or GM override while approving a short-notice request, or enter the leave on the employee's behalf? Must a reason be recorded? Who overrides the HR manager's or the GM's own short-notice annual leave?
- [ ] **Second approver for top roles.** Who is the second approver when the HR manager or the GM asks for more than 5 days? The same question applies to HR staff whose reporting manager is the HR manager.
- [ ] **Approving on behalf.** The Finance Manager's no-pay request on 26 November was approved by the HR manager, not the GM. Was the GM away, so that the on-behalf rule applied?
- [ ] **No-pay leave.** Four November requests were direct no-pay requests. Can employees ask for no-pay directly, or only get it automatically? Does payroll need a monthly no-pay export? 25 staff are marked "No-pay deducted in payroll".
- [ ] **Contract staff.** Confirm that they get 7 annual, 7 casual and 7 medical days with no carry-forward. What are their joining-year rules, and do they follow the same approval routes?
- [ ] **New-joiner casual leave.** Count completed months since the joining date (this matches both 2026 joiners), and credit monthly or upfront?
- [ ] **Medical proof.** Uploaded in the system, or marked as received by HR? Are the "more than 2 days" counted in working days?
- [ ] **Carry-forward use.** Are carried-forward days used before the new year's days? The workbook does not show whether any lapsed on 31 March.
- [ ] **Stuck requests.** What should happen to a request still pending after its leave dates? Five November requests are in this state: LR-11-001, 003, 006, 018 and 029.
- [ ] **Approved leave.** How does an employee withdraw leave that is already approved?
- [ ] **Access and visibility.** Do HR executives and the payroll executive get HR screens? Should managers see team balances or a team calendar?
- [ ] **Working week.** Does Monday to Friday also apply to the 36 warehouse and 25 field staff?
- [ ] **Accounts and sign-in.** Who creates accounts, and how do people sign in (email and password, or company Google or Microsoft sign-in)? Web only, or also mobile?
- [ ] **Reports and records.** Which reports beyond the list in this plan, and how long must records be kept?

Data points found in the workbook:

- The two 2026 joiners (EMP1072 and EMP1114) show 7 medical days taken and entitled. This matches the rule that medical is 7 from the joining year.
- Balances are formulas on three columns, so migration recomputes them and compares.
- In November, 16 of 19 annual requests had fewer than 3 working days between the email date and the first day of leave, and 12 of those were approved. The notice rule would have applied to most annual requests, so the override will be used often unless habits change.