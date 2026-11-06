# Known Issues & Scope Limits — Help Desk & Ticketing

No open product defects (see `bug-reports.md` for everything found and fixed). The items
below are **deliberate scope decisions** or sandbox limitations, recorded honestly.

## Deliberate scope limits

1. **No ticket deletion or merge.** Tickets are an audit trail; the API intentionally
   exposes no `DELETE /tickets/:id`. Test/E2E residue is removed by the test code
   directly (E2E deletes only rows carrying its own marker and asserts the seed
   survives). An admin purge/merge workflow would be a future feature.
2. **No attachments / file uploads.** Out of scope, so no upload scanning, virus
   checking or object storage is claimed. Conversations are text-only (≤ 8000 chars).
3. **No password reset / email delivery.** There is no mail provider in this sandbox;
   passwords are changed by an admin (`PATCH /auth/users/:id`). Accounts are demo/local.
4. **Category changes are not in the activity log.** `ticket_events` covers `created`,
   `commented`, `note_added`, `status_changed`, `priority_changed` and `assigned`.
   Recategorising a ticket updates `updated_at` but writes no event (schema CHECK
   predates the decision; adding a `category_changed` type needs a migration). Status,
   priority and assignment — the operationally significant moves — are all audited.
5. **Customer reply does not auto-reopen.** A customer replying to a *resolved* ticket
   is allowed, but the status stays `resolved` (only agents/admins change status).
   Reopening on reply is a product choice, not a correctness issue, and is not
   implemented.
6. **Rate-limit store is in-memory** (`express-rate-limit` default): windows reset when
   the process restarts, and multiple instances would not share counters. Fine for a
   single-process deployment; a shared store (e.g. Redis) would be needed otherwise.
   The E2E runner deliberately restarts the process to get a fresh window instead of
   weakening the shipped limit.
7. **No account lockout / 2FA / captcha.** Mitigations present: per-IP+email login
   throttling, generic failure messages, constant-time dummy verification, session
   revocation on deactivation.
8. **Trust proxy is fixed at `1`** (`app.set('trust proxy', 1)`) — correct for one
   reverse proxy; must be revisited if the topology changes.

## Sandbox / environment notes

9. **VM ships no system fonts.** Chromium cannot lay out text without them (0×0 text,
   `fill()` silently no-ops — it mimics a broken React app). `tools/browser-env.sh`
   bootstraps DejaVu into `~/.fonts` and points fontconfig at `chromelibs`; the E2E
   runner sources it. Fonts do not survive a session restore.
10. **Playwright browsers are not durable across restores.** `npx playwright install
    chromium` must be re-run when `~/.cache/ms-playwright` is empty (done this session).
11. **Port hygiene.** A long-lived dev process on `:3007` once masked the production
    smoke (ENV-001). `run-p7-e2e.sh` now kills whatever listens on the port by PID from
    `ss -ltnp` before starting the production build.
12. **PostgreSQL runs in user space** (`.pgdata` on `127.0.0.1:55432`, started with
    `tools/postgres/start.sh`); databases `help07_ticket` (app) and `help07_ticket_test`
    (suite, schema recreated per run).

## Not verified in this environment

- Real browser sign-in on a public HTTPS origin (HSTS/`Secure` cookies are configured
  for production but only exercised over `http://localhost`, which browsers treat as a
  trustworthy origin).
- Multi-instance deployment, shared rate-limit state, and TLS termination are outside
  the sandbox; no claims are made about them.
