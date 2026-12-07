# Part B: Import and seed

Source: `Leave_Balances_2026.xlsx` (sheet "Leave Balances", header on row 4, data from row 5 to row 134). Put it at `data/Leave_Balances_2026.xlsx` in the project. Load it with a one-off script `scripts/import-workbook.ts`, run with:

```
docker compose run --rm app npm run import
```

(`npm run import` runs `tsx scripts/import-workbook.ts data/Leave_Balances_2026.xlsx`.) Use `exceljs`. The balance columns are formulas, so ignore them; compute balances in code. Cell values for formulas arrive as `{ formula, result }` objects, so do not read columns L, O or R at all.

The script must be safe to re-run: start by truncating `ledger`, `approval_steps`, `leave_requests` and `employees` (with `RESTART IDENTITY CASCADE`) inside one transaction, and seed `holidays` with `ON CONFLICT DO NOTHING`.

## Column mapping (Leave Balances sheet)

| Column | Header | Goes to |
| --- | --- | --- |
| A | Emp No | `employees.emp_no` |
| B | Employee Name | `employees.name` (names are unique in the file) |
| C | Department | `employees.department` |
| D | Team | `employees.team` |
| E | Designation | `employees.designation` |
| F | Reporting Manager | Look up by name, set `reporting_manager_id`. Empty only for the GM |
| G | Location | `employees.location` |
| H | Join Date | `employees.join_date` (a date cell; convert to `YYYY-MM-DD` using its UTC parts so no day shifts) |
| I | Annual Entitlement | Not stored. Used only to check the core function |
| J | Annual B/F from 2025 | Ledger: `carry_forward`, annual, year 2026, when above 0 |
| K | Annual Taken | Ledger: `taken`, annual, year 2026, when above 0 |
| M | Casual Entitlement | Not stored. Check only |
| N | Casual Taken | Ledger: `taken`, casual, year 2026 |
| P | Medical Entitlement | Not stored. Check only |
| Q | Medical Taken | Ledger: `taken`, medical, year 2026 |
| S | No-pay Taken | Ledger: `taken`, no_pay, year 2026 |
| T | Remarks | Ignore (notes like "No-pay deducted in payroll") |

Balances in the workbook: annual = I + J - K, casual = M - N, medical = P - Q.

## Steps

1. Insert all 130 employees with `employment_type = 'permanent'`. Resolve reporting managers by name in a second pass.
2. Set `access_role`: designation "General Manager" gives `gm`; "HR Manager" gives `hr_manager`; all others `employee`.
3. Insert ledger rows for J, K, N, Q, S where the value is above 0. Set `note = 'Opening balance from workbook as at 2026-11-30'`.
4. Seed holidays: only `2026-11-24` "Il Poya". HR adds the rest in the app.
5. Do not import the November log in the MVP. Do not import contract staff (file not provided).

## Reconciliation check (must pass)

For every employee, with `asOf = "2026-11-30"` and `year = 2026`, using `entitlement` and `balance` from `leave-core.ts`:

```
annual  = entitlement(annual)  + carry_forward - taken_annual   == I + J - K
casual  = entitlement(casual)  - taken_casual                   == M - N
medical = entitlement(medical) - taken_medical                  == P - Q
```

Print any difference and exit non-zero. The entitlement rules were already checked against all 130 rows (zero differences), so a failure here means a bug in the import or the ledger. Compare with a small tolerance, since half days are fractions.

## Facts about the data

- 130 permanent staff, 13 managers including the GM (listed in the Departments sheet). The reporting lines form 4 levels.
- GM: Lalith Senaratne (EMP1001), no reporting manager. HR manager: Ruwan Jayasinghe (EMP1002), reports to the GM.
- The workbook has no email addresses, so `employees.email` stays empty. Reminders go to the outbox table for now.
- Half days exist, so `taken` values include .5.
- All balances are non-negative in the file.
