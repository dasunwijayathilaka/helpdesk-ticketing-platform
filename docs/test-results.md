# Test Results — Help Desk & Ticketing

Run date: **2026-10-19** (session re-verification of portfolio project 7).
Environment: user-space PostgreSQL 16 (`127.0.0.1:55432`), Node 24, Chromium (Playwright 1.64).

## 1. Static verification

| Check | Command | Result |
| --- | --- | --- |
| Server typecheck | `tsc --noEmit -p tsconfig.json` | **0 errors** |
| Client typecheck | `tsc --noEmit -p tsconfig.client.json` | **0 errors** |
| Production build | `npm run build` | **exit 0** — server → `dist/`, SPA `client/dist` **296.80 kB JS / 11.75 kB CSS** (hashed assets) |
| Dependency audit | `npm audit` (incl. dev) | **0 vulnerabilities** |

## 2. Integration suite (`npm test`)

**67/67 passed — 3 consecutive green runs** (suite ≈ 12 s, serial forks against the real
test database, schema recreated by `global-setup.ts`).

| Suite | Cases | Result |
| --- | --- | --- |
| `auth.test.ts` | 20 | ✅ all pass (each run) |
| `security.test.ts` | 18 | ✅ all pass |
| `tickets.test.ts` | 23 | ✅ all pass (incl. 6-way concurrent claim) |
| `dashboard.test.ts` | 6 | ✅ all pass |

Concurrency highlight (deterministic across runs): 6 parallel `POST /tickets/:id/claim`
from 6 distinct agents → **exactly 1×200 + 5×409**, final assignee = the winner, and the
activity log contains **exactly one** `assigned` event.

## 3. Production runtime smoke (`NODE_ENV=production node dist/server/index.js`, port 3007)

| Check | Observed |
| --- | --- |
| `GET /api/health` | `200 {"data":{"status":"ok","service":"helpdesk-ticketing"}}` |
| `GET /` | `200 text/html`, `Cache-Control: no-store`, `<title>Help Desk & Ticketing System` |
| `GET /tickets` (SPA fallback) | `200 text/html` |
| Hashed JS asset | `200 text/javascript` |
| Hashed CSS asset | `200 text/css` |
| CSP (production) | `script-src 'self'` — **no `unsafe-inline`**, `frame-ancestors 'none'`, `object-src 'none'` |
| Other headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security: max-age=31536000` |
| `X-Powered-By` | **absent** |
| `GET /api/tickets` unauth | **401** |
| `POST /api/tickets` without CSRF header | **403** |
| Login limiter | 10× `401` then **`429`** (per IP+email key) — a *different* account still logs in **201** immediately afterwards |

## 4. Browser E2E (`./run-p7-e2e.sh http://localhost:3007`)

**74/74 checks, exit 0 — two consecutive runs** (runner restarts the production process
each run so the in-memory login limiter starts fresh; the shipped limit stays 10/15 min).

| Area | Checks | Result |
| --- | --- | --- |
| Customer flow | 17 | ✅ (login, ticket form → detail, reply, search/filter/clear, no staff UI) |
| Agent flow | 24 | ✅ (queue scopes, claim, triage, public + internal, resolve, close/reopen) |
| Isolation | 6 | ✅ (no leakage in list/dashboard/detail; public-only surface for customer) |
| Admin flow | 7 | ✅ (user list, create, rename, self-edit guard, no hash material) |
| Route guard | 1 | ✅ customer → `/users` = Page not found |
| Mobile (390×844) | 5 | ✅ hamburger, collapsed sidebar, no horizontal overflow ×2, nav toggle |
| Cleanup | 4 | ✅ marker ticket + E2E user deleted, residue 0, **seeded 8 tickets intact** |

Browser telemetry per run: **`consoleErrors: []`, `pageErrors: []`,
`failedRequests: []`, `failureCount: 0`.**

Screenshots (10, visually verified): `docs/screenshots/customer/{dashboard,ticket-created}.png`,
`agent/{dashboard,triage,closed}.png`, `admin/{dashboard,users}.png`,
`mobile/{dashboard,nav-open,tickets}.png`.

## 5. Evidence log for this session

1. `npm ci` → lockfile install OK; PostgreSQL cluster started; both databases reachable.
2. `npm run migrate` → `Applied migrations: 0001_init.sql`; `npm run seed` → 5 users,
   8 tickets, 12 comments, 30 events; **seed re-run is idempotent** (counts unchanged).
3. Dev-mode API probe (curl): health/login/list/dashboard OK; customer sees only 5 own
   tickets with no `note_count`; foreign ticket **404**; customer status patch **403**;
   customer internal flag **403**; claim **200** then idempotent **200**; illegal
   transition **409**; comment **201**; comment on closed **409**.
4. Tests: first run 66/67 — one failure (`security` expected 404 for a customer's claim
   on a foreign ticket; endpoint is role-gated first → uniform 403). Test corrected to
   the designed behaviour (assertion bug, not product bug); then 67/67 ×3.
5. Production smoke as in §3 — first attempt appeared to fail (SPA 404, dev CSP) and was
   root-caused to a **stale dev process from an earlier probe still holding port 3007**
   (started before `client/dist` existed, so its static middleware was never mounted).
   Stale process killed; runner now kills by listening PID.
6. E2E: first run 72/74 — two failures, both real findings (see `bug-reports.md`
   BUG-002/BUG-003), fixed; then **74/74 ×2**.

## 6. Deviations / notes

- The E2E claim-check and search-check initially raced the client's async render; the
  runner now waits for the settled DOM instead of fixed timeouts (deterministic, no
  sleeps-as-assertions).
- Rate-limit cases do not weaken production limits: they construct their own app
  instance with a low limit, and the E2E runner restarts the server for a fresh window.
