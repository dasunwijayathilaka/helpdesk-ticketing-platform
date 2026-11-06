# Bug Reports — Help Desk & Ticketing

All defects found while building and verifying project 7. "Product" = shipped-code defect;
"test" = defect in the verification code; "environment" = sandbox/tooling issue.

## BUG-001 — Product (high): lost claim answered from a stale row snapshot

- **Where:** `server/modules/tickets/routes.ts`, `POST /tickets/:id/claim`.
- **Symptom:** When the atomic `UPDATE … WHERE assignee_id IS NULL` affected 0 rows, the
  handler interpreted the failure using the `resolveTicket` snapshot fetched **before**
  the update. Under concurrency the snapshot still showed `assignee_id = NULL`, so a
  losing agent received *"Resolved or closed tickets cannot be claimed"* for a perfectly
  healthy ticket that had just been taken by someone else (status stayed 409, but the
  reason was wrong and any future logic branching on the snapshot would be unsafe).
- **Found:** during design review of the 6-way claim race, before the concurrency test.
- **Fix:** on a failed claim the handler re-reads `assignee_id, status` fresh from the
  database and classifies from that: own ticket → idempotent 200, other assignee →
  409 `already assigned`, unassigned but resolved/closed → 409. Covered by
  `tickets.test.ts` T-17/T-19.

## BUG-002 — Product (medium): claim button existed in the customer DOM, hidden by CSS

- **Where:** `client/src/pages/TicketDetailPage.tsx`.
- **Symptom:** The page header rendered `#btn-claim` for customers too, merely with
  `display:none`. Server-side checks still enforced the rule, but staff controls leaked
  into every customer's DOM (visible in devtools; a CSS regression would expose it).
- **Found:** E2E check *"customer sees no claim button"* failed (locator counted the
  hidden node) — run 1 of the browser suite.
- **Fix:** the button is now rendered only when `staff && claimable`; re-built and
  re-verified (E2E green ×2, customer check now asserts absence from the DOM).

## BUG-003 — Test (medium): E2E assertions raced the async list render

- **Where:** `scripts/e2e-ui.mjs`, customer list section.
- **Symptom:** After searching, the assertion counted `tbody tr` while the **previous**
  (unfiltered) rows were still on screen: the marker row is newest, so it is also
  visible *before* filtering — the count saw 5 rows instead of 1 → false failure.
  The same pattern (fixed sleeps) in the status-filter step could flake either way.
- **Found:** run 1 of the browser suite (`no other customer ticket leaks into the
  results`, 72/74).
- **Fix:** replaced sleeps/one-shot waits with `waitForFunction` on the settled DOM
  (filtered row count = 1; marker absent after status filter) and made the clear-filters
  step wait for the marker row to return. Green ×2 afterwards with zero timing sleeps.

## BUG-004 — Test (low): IDOR expectation ignored the claim endpoint's role-first gate

- **Where:** `server/tests/security.test.ts`.
- **Symptom:** The IDOR section asserted 404 for a customer claiming a foreign ticket.
  The route runs `requireRole('agent','admin')` before ownership, so customers get 403
  for *every* ticket id — own, foreign, unknown — which by construction leaks nothing.
- **Found:** first `npm test` run (66/67).
- **Fix:** assertion updated to 403 with a comment documenting the uniform-response
  argument; no product change (uniform 403 is the stronger behaviour here).

## BUG-005 — Test (low): seed typing errors

- **Where:** `server/db/seed.ts`.
- **Symptom:** `Record<PersonKey, string>` indexed with a plain `string` (TS7053, 4
  places) and one comment authored by `'customer2'` where the author union is
  `'requester' | 'agent' | 'agent2'`.
- **Found:** first server typecheck.
- **Fix:** introduced the `PersonKey` type for requester/assignee and corrected the
  comment author to `'requester'` (the ticket *was* customer2's).

## ENV-001 — Environment: stale dev process masked the production smoke (port 3007)

- **Symptom:** Production smoke returned SPA `404` and a development CSP. Root cause: the
  very first dev probe (`tsx server/index.ts`) was still running — the recorded PID was a
  wrapper shell, so the kill missed it. Its static-file middleware had been decided at
  startup, **before `client/dist` existed**, hence 404s forever; responses came from this
  stale process, not from the production build.
- **Fix:** killed the process by listening PID (verified via `ss -ltnp`);
  `run-p7-e2e.sh` now also kills whichever process listens on `:3007` instead of trusting
  a PID file. Production smoke re-run clean (§3 of `test-results.md`).

## ENV-002 — Environment: Playwright browser binaries absent after session restore

- **Symptom:** `~/.cache/ms-playwright` empty after VM restore → headless Chromium
  unavailable; without `source tools/browser-env.sh` the VM's missing system fonts would
  additionally render zero-width text and swallow keystrokes.
- **Fix:** `npx playwright install chromium` (re-downloaded Chromium 156 headless shell,
  120 MiB) and the E2E runner sources `tools/browser-env.sh` (DejaVu fonts +
  `LD_LIBRARY_PATH`/fontconfig) before launching.

## Severity summary

| ID | Severity | Type | Status |
| --- | --- | --- | --- |
| BUG-001 | High | Product | Fixed, covered by T-17/T-19 |
| BUG-002 | Medium | Product | Fixed, covered by E2E customer checks |
| BUG-003 | Medium | Test | Fixed, E2E deterministic ×2 |
| BUG-004 | Low | Test | Fixed (assertion matches design) |
| BUG-005 | Low | Seed | Fixed at typecheck |
| ENV-001 | Ops | Environment | Fixed (port-based kill in runner) |
| ENV-002 | Ops | Environment | Fixed (browser reinstall + font bootstrap) |

No known product defects remain open; `docs/known-issues.md` lists deliberate scope
limits rather than bugs.
