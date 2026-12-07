# Part A: Core logic (the heart of the application)

Write this as one pure TypeScript module, `src/lib/leave-core.ts`: no database, no Next.js imports, no clock calls (pass dates in). Write `src/lib/leave-core.test.ts` (Vitest) from the cases at the end. Everything else in the app (pages, server actions, import script, reminder worker) calls these functions. Function names below are in the `snake_case` of the spec; use `camelCase` in code (`workingDays`, `isShortNotice`, `buildChain`, and so on).

## Constants (put in config)

```
LEAVE_TYPES          = annual, casual, medical, no_pay
NOTICE_ANNUAL_DAYS   = 3     # working days of notice for annual leave
LONG_REQUEST_DAYS    = 5     # more than this many working days needs a second approver
MEDICAL_PROOF_DAYS   = 2     # more than this many working days needs proof
CARRY_FORWARD_MAX    = 5
BACKDATE_MAX_WORKING_DAYS = 3   # placeholder, not decided by HR
```

## Date handling (avoid timezone bugs)

- Every date in the core is a `"YYYY-MM-DD"` string. Never pass `Date` objects across the module boundary.
- Inside, parse with `Date.UTC(y, m - 1, d)` and use only UTC getters (`getUTCDay`, `getUTCDate`), so the result never depends on the server's timezone.
- Monday to Friday means `getUTCDay()` from 1 to 5.
- `holidays` is a `Set<string>` of `"YYYY-MM-DD"`.
- Day counts are plain numbers (0.5 steps are exact in floating point).

## 1. Working days

`working_days(from_date, to_date, holidays, half_day=False) -> float`

- A working day is Monday to Friday and not in `holidays`.
- Count working days from `from_date` to `to_date` inclusive.
- If `half_day` is true, `from_date` must equal `to_date`, it must be a working day, and the result is 0.5.
- Raise an error when `to_date < from_date`, or the result is 0 (the request covers no working days).

## 2. Notice and backdating

`notice_working_days(submit_date, from_date, holidays) -> int`

- Number of working days from `submit_date` up to, but not including, `from_date`: loop the days in `[submit_date, from_date)` and count those that are working days. If `from_date` is not after `submit_date`, return 0 or the negative count of working days in `[from_date, submit_date)`.
- Negative or zero for a request submitted on or after the first leave day.

`is_short_notice(leave_type, submit_date, from_date, holidays) -> bool`

- True only for `annual` when `notice_working_days < NOTICE_ANNUAL_DAYS`.
- Casual and medical are never short notice.

`is_too_old(submit_date, from_date, holidays) -> bool`

- True when `from_date` is before `submit_date` by more than `BACKDATE_MAX_WORKING_DAYS` working days. Reject such requests.

## 3. Entitlement for a permanent employee

`entitlement(employee, leave_type, year, as_of_date) -> float`

Let `join_year = join_date.year`.

| Year | Annual | Casual | Medical |
| --- | --- | --- | --- |
| `year == join_year` | 0 | 0.5 x completed months since `join_date` up to `as_of_date` | 7 |
| `year == join_year + 1` | By join quarter: months 1-3 give 14, 4-6 give 10, 7-9 give 7, 10-12 give 4 | 7 | 7 |
| later years | 14 | 7 | 7 |

- Completed months: month difference between `as_of_date` and `join_date`, minus 1 if the day of month in `as_of_date` is earlier than the join day.
- `no_pay` has no entitlement (unlimited).
- Contract staff: 7 annual, 7 casual, 7 medical in every year.
- This function was checked against all 130 rows of the workbook (as at 2026-11-30) with zero differences.

## 4. Carry-forward and balance

`carry_forward(previous_year_annual_balance) -> float` is `min(max(balance, 0), CARRY_FORWARD_MAX)`. It applies to annual leave of permanent staff only. Contract staff get none.

`balance(employee, leave_type, year, as_of_date, ledger_entries) -> float`

```
balance = entitlement(...)
        + (sum of carry_forward entries   if leave_type == annual)
        + sum of adjustment entries
        - sum of taken entries
```

Ledger entries are stored positive; `taken` is subtracted. A balance can never be shown below 0 by the no-pay split below, but compute it as is.

## 5. No-pay split

`split_paid_and_no_pay(requested_days, available_balance) -> (paid_days, no_pay_days)`

- `paid = min(requested_days, max(available_balance, 0))`
- `no_pay = requested_days - paid`
- Example: 2 days requested, 1.5 available gives paid 1.5, no-pay 0.5.
- Computed at final approval, not at submission. At submission show a preview using the same function.

## 6. Roles

- `gm`: the employee whose designation is General Manager.
- `hr_manager`: the employee whose designation is HR Manager.
- A manager is anyone with direct reports (derived, not stored).

## 7. Approval chain

`build_chain(request, employees) -> list of steps`

Inputs: requester, `requested_days`, `short_notice`.

1. `first = requester.reporting_manager`. If the requester has none (the GM), `first = hr_manager`.
2. `needs_second = requested_days > LONG_REQUEST_DAYS`.
3. `needs_override = short_notice`.
4. `second_actor = hr_manager`, or `gm` when the requester is the HR manager.
5. `steps = [first]`. If `needs_second or needs_override`, and `second_actor` is neither `first` nor the requester, append `second_actor`.

Resulting routes (all checked against the workbook's hierarchy):

| Requester | Short request | Over 5 working days |
| --- | --- | --- |
| Regular employee | Reporting manager | Reporting manager, then HR manager |
| Manager under another manager (Area Sales, Warehouse, Logistics, Call Centre) | That manager | That manager, then HR manager |
| Manager under the GM | GM | GM, then HR manager |
| HR manager | GM | GM (second step is skipped because it would also be the GM) |
| GM | HR manager | HR manager (second step skipped) |

## 8. Who can act on a step

`can_act(user, step, request) -> bool`

- True when `user` is the step's approver.
- Also true when `user` is the HR manager, is not the requester, and the step is pending. Record `on_behalf = true`. This is the "HR manager can approve for an absent approver" rule.
- Never true for the requester acting on their own request.
- Override: only a user who is `hr_manager` or `gm`, and not the requester, may tick override when approving.

## 9. State machine

| From | Event | To |
| --- | --- | --- |
| (new) | submit, after validation | `pending`, `current_step = 1` |
| `pending` | approve step k, more steps remain | `pending`, `current_step = k + 1` |
| `pending` | approve the last step | `approved` (see below) |
| `pending` | reject at any step | `rejected` |
| `pending` | requester cancels | `cancelled` |
| `approved`, `rejected`, `cancelled` | anything | not allowed |

Approving the last step:

1. If `short_notice` and no override was recorded on any step, refuse with "override required".
2. Compute `balance` for the request's type and year, then `split_paid_and_no_pay(requested_days, balance)`.
3. Write ledger entries: a `taken` entry of `paid_days` for the leave type, and a `taken` entry of `no_pay_days` for `no_pay` when it is above 0.
4. Store `paid_days` and `no_pay_days` on the request.

## 10. Submission validation (in this order)

1. The requester is active, and `leave_type` is annual, casual or medical.
2. `working_days(...)` succeeds (dates ordered, half day only on one working day, at least one working day).
3. `is_too_old(...)` is false.
4. Compute `short_notice` and store it. Do not reject short notice; it needs the override instead.
5. `proof_required = leave_type == medical and requested_days > MEDICAL_PROOF_DAYS`.
6. Build the chain and create the steps.

## Test cases (write these first)

| Case | Input | Expected |
| --- | --- | --- |
| Working days across a holiday | 2026-11-23 to 2026-11-25, holiday 2026-11-24 | 2 |
| Working days over a weekend | 2026-11-09 to 2026-11-16 | 6 |
| Working days in a week | 2026-11-25 to 2026-11-27 | 3 |
| Half day | 2026-11-16, half day | 0.5 |
| Half day on a range | 2026-11-16 to 2026-11-17, half day | error |
| Weekend only | 2026-11-14 to 2026-11-15 | error |
| Notice ok | Submit Mon 2026-11-16, annual leave from Thu 2026-11-19 | notice 3, not short |
| Notice short | Submit Fri 2026-11-20, annual leave from Wed 2026-11-25, holiday 11-24 | notice 2, short |
| Notice short, same day | Submit and leave both 2026-11-17, annual | short |
| Casual never short | Same dates as the same-day case, casual | not short |
| Joining year (EMP1072) | Join 2026-03-02, year 2026, as of 2026-11-30 | annual 0, casual 4, medical 7 |
| Joining year (EMP1114) | Join 2026-08-17, year 2026, as of 2026-11-30 | annual 0, casual 1.5, medical 7 |
| Second year Q1 (EMP1015) | Join 2025-02-15, year 2026 | annual 14, casual 7, medical 7 |
| Second year Q4 (EMP1027) | Join 2025-11-03, year 2026 | annual 4 |
| Third year | Join 2019-09-28, year 2026 | annual 14, casual 7, medical 7 |
| Carry-forward cap | Previous annual balance 8 | 5 |
| Carry-forward small | Previous annual balance 2.5 | 2.5 |
| Carry-forward negative | Previous annual balance -1 | 0 |
| No-pay split | 2 requested, 1.5 available | paid 1.5, no-pay 0.5 |
| No-pay split none | 1 requested, 3 available | paid 1, no-pay 0 |
| Chain, regular employee | Prabath Rathnayake (EMP1050), 1 day, not short | Chamika Ranaweera only |
| Chain, over 5 days | Prabath Rathnayake, 6 days | Chamika Ranaweera, then Ruwan Jayasinghe |
| Chain, manager under manager | Sunil Dharmapala, 1 day | Nadeesha Silva only |
| Chain, manager under GM | Dilini Perera, 1 day | Lalith Senaratne only |
| Chain, GM | Lalith Senaratne, 6 days | Ruwan Jayasinghe only |
| Chain, HR manager | Ruwan Jayasinghe, 6 days | Lalith Senaratne only |
| Short notice adds HR step | Regular employee, 1 day annual, short | Reporting manager, then HR manager |
| Cannot approve own | Any user acting on their own request | `can_act` false |
| Override required | Short-notice request, approvals without override | final approval refused |
| Override by wrong role | A regular manager ticks override | refused |
| Cancel after approval | Approved request, requester cancels | refused |
