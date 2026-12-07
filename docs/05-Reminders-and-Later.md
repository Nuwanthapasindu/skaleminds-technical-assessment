# Part E: Reminder worker, and what comes after the MVP

## Daily reminder (Should, last minute)

Next.js has no built-in scheduler, so the reminder runs in its own `worker` container (see `06-Docker-and-Project-Layout.md`).

- File: `worker/reminders.ts`, started with `npx tsx worker/reminders.ts`. It uses `node-cron` with the schedule `0 10 * * 1-5` and `timezone: "Asia/Colombo"`.
- It imports the same `db.ts` and `leave-core.ts` as the app, and exports `sendReminders(today: string)` so it can be called directly in a test with a fixed date.
- Skip the run when `today` is in `holidays`.
- For each approver (an employee with at least one pending approval step assigned to them, where it is that step's turn: `step_no == request.current_step`):
  - Build one message listing every pending request: ref, requester, leave type, dates, working days, and a link to `/approvals`.
  - Insert one row into `email_outbox` and print it to the worker's console.
- If an approver has nothing pending, send nothing.
- Requests waiting for the HR manager appear in the HR manager's list.
- Real SMTP is later: it needs employee email addresses, which the workbook does not have.

## Backlog after the MVP (in this order)

1. **Year-end carry-forward run, before 1 January 2027.** For each permanent employee: `carryForward(annual balance at year end)` becomes a 2027 ledger entry. Needed for the cut-over at the year boundary.
2. **Real sign-in.** Password or company Google or Microsoft sign-in, and who creates accounts.
3. **Employee emails and SMTP.** Add addresses, send the outbox, add the submit and decision emails.
4. **Holidays for 2027.** HR enters Poya days and other public holidays.
5. **Contract staff.** Import the 20 people from their file, with the 7 / 7 / 7 rules.
6. **31 March lapse.** Remove unused carry-forward after 31 March (a `lapse` entry).
7. **Reports.** Balances by employee and department, leave taken per month, no-pay days per month, requests pending.
8. **Balance adjustments by HR**, with a note and an audit trail.
9. **Stuck requests.** Handle requests still pending after their leave dates (five in November).
10. **History import.** The 40 November requests, if HR wants them in the system.
11. **Production setup.** Production Docker build (`next build`, standalone output), HTTPS, backups for the Postgres volume, secrets outside the repository.

## Decisions HR still owes (the build used defaults)

See "MVP defaults" in `00-README-MVP-Plan.md` and the open questions in `Leave-Management-System-Plan.md`. The most likely to change the code:

- How the override works (approve with a tick, or enter on behalf, and whether a reason is recorded).
- Who is the second approver when the HR manager or the GM asks for more than 5 days.
- Whether pending requests reserve balance.
- The backdating limit.
- Whether the 3-working-day notice also applies to half-day annual leave.
