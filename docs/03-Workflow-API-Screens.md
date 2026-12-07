# Parts C and D: Workflow, pages and PWA (Next.js App Router)

All business rules live in `src/lib/leave-core.ts` (see `01-Core-Logic.md`). Pages are server components that read from Postgres. Writes are server actions that load data, call the core, and write results in one transaction (see `02-Data-Model.md`). Keep the UI plain.

## Session (demo only)

- `/login` shows a dropdown of active employees (emp no and name). The server action stores the employee id in a signed, HTTP-only cookie (HMAC with `SESSION_SECRET`; the `jose` library is fine).
- Middleware redirects to `/login` when there is no valid cookie, except for `/login`, `/manifest.webmanifest`, `/sw.js` and `/icons/*`.
- Replace with real sign-in before using real data. Nothing here is secure.
- Roles for the logged-in employee: `gm` and `hr_manager` from `access_role`; manager means having direct reports.

## Pages and actions

| Route | Who | What |
| --- | --- | --- |
| `/` | Everyone | Redirect to `/balances` |
| `/balances` | Everyone | Own balances: annual, casual, medical, no-pay taken, carry-forward. Pending days shown beside each type |
| `/requests/new` | Everyone | Form: leave type (annual, casual, medical), from, to, half-day tick, reason. Shows a live preview from `POST /api/preview` |
| `POST /api/preview` (route handler) | Everyone | Returns working days, short-notice flag, paid and no-pay split preview, and the approval chain (names) |
| `submitRequest` (server action) | Everyone | Runs the submission validation in the core, creates request and approval steps |
| `/requests` | Everyone | Own requests with status and current approver. Cancel button on pending rows |
| `cancelRequest` (server action) | Requester | Only while `pending` |
| `/approvals` | Approvers | Pending steps assigned to me, where it is that step's turn. The HR manager also sees every other pending step marked "on behalf" |
| `approveStep` (server action) | Approver | Fields: comment, override tick. Uses `canAct`. Final step runs the approval routine |
| `rejectStep` (server action) | Approver | Field: comment |
| `/admin/holidays` | HR manager | List, add and delete holidays |
| `markProofReceived` (server action) | HR manager | Mark medical proof received |
| `/admin/balances` | HR manager, GM | All employees with balances by type, filter by department |

## Rules the pages and actions must enforce

- Employees see only their own balances and requests.
- A manager sees steps assigned to them, not other people's requests.
- The override box is shown and accepted only for the HR manager and the GM, and never on their own request.
- All decisions record `acted_by`, and `on_behalf = true` when the HR manager acts for someone else.
- A rejection ends the request. Cancel is refused after approval.
- Every list shows request `ref`, employee, dates, working days, status.
- Every action re-checks permissions on the server. Hiding a button is not enough.

## Screens

| Screen | Contents |
| --- | --- |
| Layout | Name of the logged-in user, links by role, logout. Mobile-first, since this is a PWA |
| Balances | One card per type: entitlement, carry-forward (annual), taken, remaining, pending days. Note on the 31 March deadline for carry-forward |
| New request | The form, with the live preview |
| My requests | Table with a Cancel button on pending rows |
| Approvals | Table: requester, type, dates, days, paid and no-pay split, short-notice flag, medical proof flag, comment box, Approve, Reject, and an Override checkbox for HR manager and GM |
| Holidays | List and add form |
| All balances | Employees by row, three balance columns |

## Wording the user will see

- Short notice: "Annual leave needs 3 working days' notice. This request needs an override by the HR manager or GM."
- Excess days: "Days beyond your balance are recorded as no-pay leave."
- Medical: "A medical request of more than 2 days needs proof. HR will mark it received."

## PWA (installable, kept minimal)

- `src/app/manifest.ts` returns the web app manifest: name "ABC Leave", `short_name` "Leave", `start_url` "/balances", `display` "standalone", theme and background colours, icons 192x192 and 512x512 (plain coloured squares are fine for the MVP) in `public/icons/`.
- `public/sw.js`: a small service worker that caches the static app shell (icons, `/_next/static/*`) and does nothing for pages or actions. Do not cache authenticated pages, and do not queue offline writes. Offline use is not a goal.
- Register the worker from a small client component in the root layout, in production builds only (it is fine for it not to register under `next dev`).
- Add `<meta name="viewport" content="width=device-width, initial-scale=1">` and `appleWebApp` metadata.
- Installability needs HTTPS except on `localhost`. Put the app behind HTTPS before real users install it.
