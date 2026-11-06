# Test Plan — Help Desk & Ticketing

## 1. Scope and goals

Verify that the three roles can complete their real work through the public interfaces, and
that every server-enforced invariant holds **regardless of what the client sends**:

1. Authentication & session lifecycle (login, logout, throttling, deactivation).
2. RBAC: customer vs agent vs admin capabilities.
3. Cross-tenant isolation (IDOR): tickets, comments, events, dashboards.
4. Internal-note privacy on every customer-visible surface.
5. Ticket lifecycle correctness (legal/illegal transitions, resolve/reopen timestamps,
   conversation lock on closed tickets).
6. Claim atomicity under concurrency.
7. Input validation, error hygiene, security headers, CSRF.
8. Browser-level flows for all roles + responsive layout.

## 2. Test strategy (three layers)

| Layer | Tool | Target | Entry point |
| --- | --- | --- | --- |
| Integration | Vitest 5 + Supertest | Real Express app over real HTTP against a **real PostgreSQL test database** (`help07_ticket_test`, schema recreated per run) | `npm test` |
| Production smoke | curl | Built server (`NODE_ENV=production`, port 3007): headers, content types, SPA fallback, 401/403/429 | see `test-results.md` |
| Browser E2E | Playwright (Chromium, headless) | Production build through the real UI: customer, agent, admin, mobile | `./run-p7-e2e.sh http://localhost:3007` |

No mocks anywhere: tests exercise the same routers, middleware, SQL and password hashing
that ship. The suite runs serially (`fileParallelism: false`) so database state is
deterministic.

## 3. Fixtures

- `server/tests/helpers.ts`: `createUser`/`createSession`/`login` (unique `@help.test.local`
  addresses per case), `req(cookie)` (adds the CSRF header), `createTicket`,
  `addComment`.
- Every case creates its own users and tickets; nothing depends on the seed data and no
  case deletes another case's rows.
- Rate-limit cases build a **dedicated app instance** with real-world limits
  (`createApp({ rateLimitAuth: 5 })`) because the shared test app raises limits to keep
  the rest of the suite fast.
- The concurrency case fires 6 parallel claims from 6 freshly created agents.

## 4. Test items and expected results

1. **Auth** — 20 cases: generic 401 (no user enumeration), payload validation, session
   round-trip, logout revocation, deactivation revoking sessions + 403 on relogin, admin
   user CRUD incl. self-edit guards, staff directory restrictions, limiter behaviour
   (429 threshold, per-email keying, success below threshold).
2. **Security** — 18 cases: headers (nosniff/CSP/referrer/no `X-Powered-By`), CSRF
   (missing header 403, foreign Origin 403, same-origin 201), full 401 boundary listing,
   invalid cookie, RBAC matrix, IDOR walls (detail/comments/events/patch/comment/claim +
   list & dashboard leakage probes), internal-note invisibility across all five surfaces,
   malformed id/JSON handling, 413 payload cap, no password hash anywhere.
3. **Tickets** — 23 cases: creation defaults/validation, pagination & ordering, filter
   axes (status/priority/category/q), staff scopes, customer scoping, detail split of
   staff-only fields, triage (priority/category/assignment + audit events), full
   lifecycle walk incl. reopen clearing `resolved_at`, illegal/repeat transitions → 409,
   customer edit rights (allowed while open, 403 triage, 409 on resolved), claim rules
   (win/idempotent/conflict/resolved), **6-way concurrent claim → exactly 1×200 + 5×409
   with a single `assigned` event**, comments (order, internal rules, closed lock,
   empty-body 400).
4. **Dashboard** — 6 cases: auth, customer scoping (counts/priority/recent without
   leakage), staff queue + workload, count deltas across create/claim/resolve, stranger
   isolation, health probe.

**Pass criteria:** all 67 integration cases green ×3 consecutive runs; production smoke
observations as listed in `test-results.md`; E2E 74/74 with 0 console errors, 0 page
errors, 0 unexpected HTTP failures, ×2 runs.

## 5. Non-functional checks

- Security headers and strict CSP verified on the production process.
- Rate limiting probed against the production process (10 failures → 429, other accounts
  unaffected).
- Payload cap (100 kB JSON) and parameterised-SQL-only (no injection surface) exercised.
- Responsive layout: 390×844 viewport, off-canvas nav toggle, no horizontal overflow on
  dashboard and ticket list.
- Browser console/page error capture during every E2E run (failures are fatal).

## 6. Exit / regression policy

- A build is releasable only when: typecheck 0 errors, build exit 0, 67/67 tests,
  74/74 E2E, production smoke as documented, `npm audit` 0 vulnerabilities.
- Environment-caused failures (fonts, stale ports, I/O stalls) are root-caused and
  recorded in `bug-reports.md` rather than papered over with retries.
