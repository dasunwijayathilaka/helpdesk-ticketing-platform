# Test Cases — Help Desk & Ticketing

Case IDs map to the Vitest suites (67 automated cases) and the Playwright E2E (74 checks).
"Automated" means the case runs on every `npm test`; E2E checks run via `run-p7-e2e.sh`.

## A. Authentication (suite `auth.test.ts`, 20 cases)

| ID | Case | Expected |
| --- | --- | --- |
| A-01 | Login with valid credentials | 201, safe user, cookie set, no `password` field |
| A-02 | Wrong password | 401 generic `Invalid email or password` |
| A-03 | Unknown email | 401 identical generic message (no enumeration) |
| A-04 | Malformed login payload | 400 with field details |
| A-05 | `GET /me` with session | 200 with own id/role |
| A-06 | Protected routes without session | 401 for `/auth/me`, `/tickets`, `/dashboard` |
| A-07 | Logout | Session destroyed; later `/me` 401 |
| A-08 | Deactivate user (admin) | 200; target sessions revoked; relogin 403 |
| A-09 | Admin creates/reads/updates a user | 201/200/200, list has no password material |
| A-10 | Duplicate email | 409 `already exists` |
| A-11 | Non-admin user admin endpoints | 403 for agent and customer |
| A-12 | Admin self-deactivate / self-re-role | 400 both |
| A-13 | Patch unknown user id | 404 |
| A-14 | Empty user update | 400 |
| A-15 | Role changes customer→agent→admin→customer | 200 each, role echoed |
| A-16 | Staff directory for admin+agent | 200, `id`/`displayName` only, no email/password |
| A-17 | Staff directory for customer/anonymous | 403 / 401 |
| A-18 | Repeated failed logins | 429 after the configured threshold |
| A-19 | Limiter keyed per email | Throttled address 429; other address still 201 |
| A-20 | Correct credentials below threshold | 201 |

## B. Security (suite `security.test.ts`, 18 cases)

| ID | Case | Expected |
| --- | --- | --- |
| S-01 | Security headers on API | nosniff, CSP/frame policy, referrer policy, no `X-Powered-By` |
| S-02 | Mutation without `X-Requested-With` | 403 naming the header |
| S-03 | Mutation from foreign Origin | 403 `Cross-origin request blocked` |
| S-04 | Same-origin mutation (ephemeral listener) | 201 |
| S-05 | 401 boundary over 9 protected routes | 401 each |
| S-06 | Garbage session cookie | 401 |
| S-07 | All roles read dashboard + tickets | 200 each |
| S-08 | Customer triage attempts (claim/status/priority) | 403 each |
| S-09 | Customer hits staff directory | 403 |
| S-10 | Non-admin hits user admin | 403 |
| S-11 | Foreign ticket: detail/comments/events/patch/comment | 404 each (existence hidden) |
| S-12 | Foreign ticket claim by customer | 403 for every id (uniform, no signal) |
| S-13 | Foreign ticket in intruder list/dashboard, secret text | Absent from JSON |
| S-14 | Internal note across 5 customer surfaces | Never `INTERNAL:`/`note_added`; staff still sees it; third customer 404 |
| S-15 | Malformed uuid on 3 routes | 400 `Invalid id` |
| S-16 | Unknown well-formed uuid | 404 |
| S-17 | Malformed JSON / 120 kB payload | 400 JSON / 413 |
| S-18 | Password material in users/dashboard/tickets responses | Absent; health probe 200 `helpdesk-ticketing` |

## C. Tickets (suite `tickets.test.ts`, 23 cases)

| ID | Case | Expected |
| --- | --- | --- |
| T-01 | Create with defaults | 201, open/normal/other, `ticket_no ≥ 1001`, requester set, `created` event |
| T-02 | Agent can log tickets | 201 |
| T-03 | Create payload validation (5 invalid shapes) | 400 each |
| T-04 | Create without session | 401 |
| T-05 | Pagination + ordering | meta correct; later ticket first; comment re-tops the list |
| T-06 | Filters: status/priority/category/q/no-match | Exact row sets, `meta.total 0` for no-match |
| T-07 | Staff scopes `mine`/`unassigned` | Own assignments only; unassigned excludes claimed |
| T-08 | Customer scoping | Other customer's ticket/subject never listed |
| T-09 | Detail: staff vs requester field split | Staff get `note_count`/`assignee_email`; customer does not |
| T-10 | Detail 404 unknown uuid / 400 garbage | 404 / 400 |
| T-11 | Priority + category triage | 200, exactly one `priority_changed` with from/to; repeat adds no event |
| T-12 | Assignment incl. non-staff assignee | 400 for customer assignee; assign+unassign → 2 `assigned` events (second `to_value NULL`) |
| T-13 | Lifecycle walk + reopen | open→in_progress→resolved→closed→open; `resolved_at` set then cleared; event sequence exact |
| T-14 | Illegal/repeat transitions | 409: open→closed, same status, closed→resolved, closed→in_progress; state unchanged |
| T-15 | Customer edits subject/body while open | 200 with new values |
| T-16 | Customer triage attempts + edit after resolve | 403 ×4, then 409 `no longer be edited` |
| T-17 | Claim win/idempotent/conflict/resolved | 200 → 200 → 409 `already assigned` → 409 |
| T-18 | Claim by customer / anonymous | 403 / 401 |
| T-19 | **6 concurrent claims** | Exactly 1×200 + 5×409; final assignee = winner; exactly 1 `assigned` event |
| T-20 | Public conversation order + authors | 3 messages chronological, staff author named |
| T-21 | Internal notes | Customer flag → 403; staff note 201; customer sees 1 of 2; events hide `note_added` from customer |
| T-22 | Closed ticket conversation lock | Customer **and** staff 409; after reopen 201 |
| T-23 | Empty comment | 400 |

## D. Dashboard (suite `dashboard.test.ts`, 6 cases)

| ID | Case | Expected |
| --- | --- | --- |
| D-01 | Requires authentication | 401 |
| D-02 | Customer scoping | `scope: mine`, own counts/priority/recent only; `mine`/`workload` absent; stranger's ticket absent |
| D-03 | Staff queue | `scope: all`, queue counters, workload includes the agent, category counts |
| D-04 | Count deltas | create +1 total/open/unassigned; claim −1 unassigned +1 mine; resolve moves open→resolved |
| D-05 | Stranger isolation | Counts 0, recent empty, no marker/secret text |
| D-06 | Health probe | 200 `service: helpdesk-ticketing` without auth |

## E. Browser E2E (`scripts/e2e-ui.mjs`, 74 checks)

| Area | Checks | Highlights |
| --- | --- | --- |
| Customer | 20 | Login/nav/dashboard, real ticket form → detail (HD number, badges), no triage/claim/internal UI, public reply, search/filter/clear |
| Agent | 26 | Support dashboard + workload, unassigned queue filter, claim (banner, assignee, button gone), status/priority changes, public reply + internal note (`3 messages`), resolve + activity entries, close locks conversation, reopen restores it + clears resolved panel |
| Isolation & customer surface | 10 | Other customer: no search/dashboard leakage, foreign URL → `Ticket not found` with no content; customer sees public reply only (`2 messages`), no internal text/events, can reply while resolved |
| Admin | 8 | Dashboard, nav, user list (no hash material), create modal, rename modal, self-edit disabled |
| Guard | 1 | Customer → `/users` renders Page not found |
| Mobile | 5 | Hamburger visible, sidebar collapsed, no overflow (dashboard + list), nav toggle |
| Cleanup | 4 | Marker ticket + E2E user deleted, zero residue, **seeded 8 tickets intact** |

Cross-cutting: 0 console errors, 0 page errors, 0 unexpected HTTP failures per run;
screenshots written to `docs/screenshots/{customer,agent,admin,mobile}/`.
