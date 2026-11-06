# Help Desk & Ticketing System

## 1. Project Overview

A support-ticketing system with **server-enforced visibility and lifecycle rules**: customers
open tickets and follow the conversation, agents triage, claim and resolve them, and every
visibility decision is made on the server from role + ownership — never from what the browser
believes. Agent-only **internal notes** are invisible to customers on every read path, and
concurrent claims of the same ticket are resolved by the database, not by hope.

This is portfolio project 7 of 10. It reuses the verified engineering patterns of projects 1–6
(Express 5 + Zod + PostgreSQL, React 19 SPA, Vitest integration tests, headless-browser E2E)
but has an **independent database, business rules, tests, and documentation**.

**Roles:** `customer` (open tickets, reply to own tickets, edit own open tickets), `agent`
(the whole queue: triage, claim, assign, resolve/close, public replies + internal notes),
`admin` (everything + user management).

## 2. Features

**Customer**
- Opens tickets (subject, description, category, priority) and sees **only their own** —
  anyone else's ticket id is **404 server-side**, never 403
- Follows the public conversation and the activity trail; can reply while the ticket is
  not closed, and can edit subject/description of their own **open/in-progress** ticket
- Never sees internal notes: not in comments, not in activity events, not as counters
- Dashboard scoped to their own tickets: status mix, priority mix, recent activity

**Agent / Admin**
- Queue with filters (status, priority, category, free text) and scopes
  (*everyone's / assigned to me / unassigned*), newest activity first, paginated
- **Atomic claim**: `UPDATE … WHERE assignee_id IS NULL` means exactly one of six
  concurrent agents wins; the rest get **409**, and the audit trail records exactly one
  assignment
- Triage: status lifecycle, priority, category, reassignment (assignees must be active
  staff — a customer as assignee is **400**)
- Public replies and **internal notes** (staff-only; customers posting one is **403**)
- Dashboard with queue counts, priority/category mix, agent workload, recent tickets

**Admin** — everything above, plus user management (create, re-role, activate/deactivate
with immediate session revocation).

**Server-enforced invariants (never trusted to the client)**
- **Lifecycle**: `open ↔ in_progress → resolved → closed`, reopen allowed from
  `resolved`/`closed`. Illegal moves (e.g. `open → closed`, `closed → resolved`,
  same-status) are **409**; `resolved_at` is written on resolve and cleared on reopen.
- **Conversation lock**: comments on a closed ticket are **409** for everyone until it
  is reopened.
- **404, not 403, for tickets the caller may not see**, so UUIDs cannot be probed.
  (The claim endpoint is role-gated *before* ownership, so a customer always gets the
  same **403** for every id — also zero information.)
- **Internal-note privacy**: `is_internal` rows and their `note_added` events are
  filtered on every customer-visible read path; staff-only counters are stripped from
  JSON responses rather than hidden in CSS.
- Customers may only edit their own ticket's text, and only while it is open work;
  triage fields are staff-only (**403**).

## 3. Technology Stack

| Layer | Choice |
| --- | --- |
| Runtime | Node.js ≥ 20.19 (ESM) |
| API | Express 5, Zod validation, Helmet, express-rate-limit, cookie-session auth |
| Database | PostgreSQL 16 (`pg`, parameterised SQL only — no ORM) |
| Frontend | React 19 + React Router 7, hand-rolled CSS design system, Vite 8 build |
| Tests | Vitest 5 + Supertest (67 integration cases), Playwright (74 browser checks) |
| Passwords | scrypt from `node:crypto` (N=16384, r=8, p=1) |

## 4. Getting Started

```bash
npm ci                      # install from the lockfile
cp .env.example .env        # then set DATABASE_URL, TEST_DATABASE_URL, SESSION_SECRET
npm run migrate             # apply migrations/0001_init.sql
npm run seed                # demo users + 8 tickets with comments and events
npm run dev                 # API :3007 + Vite dev server (concurrently)
```

Seed accounts (password `LocalDemo!2026`, overridable with `ADMIN_PASSWORD`):

| Email | Role |
| --- | --- |
| `admin@help.local` | admin |
| `agent@help.local`, `agent2@help.local` | agent |
| `customer@help.local`, `customer2@help.local` | customer |

`.env.example` carries placeholders only; the real `.env` is gitignored.

## 5. Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | API (tsx watch) + Vite dev server together |
| `npm run typecheck` | `tsc --noEmit` for **both** the server and client tsconfigs |
| `npm run build` | typecheck → emit server to `dist/` → bundle SPA to `client/dist/` |
| `npm start` | run the production build (`node dist/server/index.js`) |
| `npm test` | Vitest integration suite (67 cases, real HTTP + real PostgreSQL) |
| `npm run migrate` / `npm run migrate:test` / `npm run seed` | schema and demo data |
| `node scripts/e2e-ui.mjs <baseURL>` | browser E2E (74 checks) — see §7 |
| `node scripts/shoot.mjs <base> <out> <pages…> [--login e p]` | screenshots + console-error report |

## 6. Architecture

```
server/
  app.ts                 # middleware order: helmet → cors → json → cookies → CSRF →
                         # rate limits → session → routers → static SPA → errors
  config.ts              # zod-validated env; test/prod/dev switches
  db/{pool,migrate,seed}.ts
  lib/{errors,access,validate,pagination,password,session}.ts
  middleware/{auth,error,security}.ts
  modules/
    auth/routes.ts       # login/logout/me, admin user management, staff directory
    tickets/routes.ts    # list/create/read/update/claim + comments + events
    dashboard/routes.ts  # role-scoped overview + agent workload
  tests/                 # helpers + 4 suites (auth, security, tickets, dashboard)
client/src/
  pages/                 # Dashboard, Tickets, TicketDetail, NewTicket, Users, Login
  components/            # Layout, ui (badges/modal/pagination/…), charts
  api.ts, auth.tsx, types.ts
migrations/0001_init.sql # users, sessions, tickets, ticket_comments, ticket_events
scripts/e2e-ui.mjs       # browser E2E with marker-based self-cleanup
```

JSON everywhere is the envelope `{ data, meta? }` or `{ error: { code, message, details? } }`.

## 7. Verification (re-verified 2026-10-19)

- Typecheck (server + client): **0 errors** · `npm run build`: **exit 0** (server → `dist/`,
  SPA 296.80 kB JS / 11.75 kB CSS)
- `npm test`: **67/67 passed, 3 consecutive green runs** — auth 20, security 18,
  tickets 23, dashboard 6 (suite ~12s)
- Production runtime (`NODE_ENV=production`, port 3007): health `service: helpdesk-ticketing`;
  SPA `/` and `/tickets` `200 text/html` `no-store`; hashed assets `text/javascript` /
  `text/css`; strict CSP (`script-src 'self'`), nosniff, frame options, referrer policy, HSTS;
  `X-Powered-By` absent; unauth **401**; CSRF **403**; login limiter **10×401 → 429**
  while other accounts still sign in (**201**, keyed per IP+email)
- Browser E2E (`./run-p7-e2e.sh http://localhost:3007`): **74/74 checks, exit 0, ×2 runs** —
  0 console errors, 0 page errors, 0 unexpected HTTP failures. Customer 20 / agent 26 /
  isolation 10 / admin 8 / guard 1 / mobile 5 / cleanup 4. Self-marking (`E2E <epoch>`) and
  self-cleaning: the run deletes only its own residue and asserts the seeded 8 tickets survive
- Screenshots: 10 (customer 2, agent 3, admin 2, mobile 3 @390×844), visually verified
- `npm audit`: **0 vulnerabilities** (incl. dev)
- Docs: README + `docs/{api,test-plan,test-cases,test-results,bug-reports,security,known-issues}.md`
  + screenshots

See `docs/test-results.md` for the captured evidence and `docs/bug-reports.md` for defects
found and fixed during this build.
