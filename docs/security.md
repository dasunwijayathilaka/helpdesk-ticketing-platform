# Security Notes — Help Desk & Ticketing

## 1. Authentication & sessions

- Passwords hashed with **scrypt** from `node:crypto` (N=16384, r=8, p=1, 64-byte keys,
  per-user 16-byte salt, `timingSafeEqual` comparison). No custom cryptography.
- Login is **constant-shape**: unknown email still performs a dummy scrypt verification
  (`dummyVerify`) and returns the same `Invalid email or password` 401 — no user
  enumeration by status, message or timing class.
- Sessions: opaque 256-bit token in an **httpOnly, SameSite=Lax, path=/** cookie
  (`help07_sid`, `Secure` in production). Only the **SHA-256 hash** of the token is
  stored (`sessions.token_hash`); the raw token never touches the database.
- Session rows expire (`expires_at`, 7 days) and `last_seen_at` is throttled to one
  write per 5 minutes. Deactivating a user deletes all their sessions immediately, and
  login for a deactivated account is 403.
- Login throttling: **10 / 15 min per (IP + email)** via `express-rate-limit`
  (`keyGenerator = ip + lower(email)`), returning 429 with a JSON error. Probed against
  the production process: 10×401 → 429 while a different account still signs in 201.
  General API limiter: 600/min. Test env raises limits so the suite never weakens them.

## 2. CSRF & CORS

Cookie-based mutations are protected by two independent layers in `middleware/security.ts`:

1. **Custom header requirement** — every `POST/PUT/PATCH/DELETE` under `/api` must send
   `X-Requested-With: XMLHttpRequest`. Cross-site forms cannot set it, and the CORS
   preflight for foreign origins is refused (below), so a cross-origin XHR cannot add it
   either. Violation → **403** naming the header.
2. **Origin check** — when an `Origin` header is present its host must equal the request
   host; otherwise → **403** `Cross-origin request blocked`.

CORS is an **explicit allowlist** (`APP_ORIGIN` + local dev ports) with
`credentials: true`; unknown origins receive no CORS headers at all (not `*`).

## 3. Authorization (RBAC)

| Capability | customer | agent | admin |
| --- | --- | --- | --- |
| Open ticket | ✅ | ✅ | ✅ |
| Read own tickets / comments / events | ✅ | — | — |
| Read all tickets | ❌ | ✅ | ✅ |
| Triage (status/priority/category/assign) | ❌ **403** | ✅ | ✅ |
| Claim | ❌ **403** | ✅ | ✅ |
| Internal notes | ❌ **403** | ✅ | ✅ |
| Staff directory (`/auth/agents`) | ❌ **403** | ✅ | ✅ |
| User management (`/auth/users`) | ❌ **403** | ❌ **403** | ✅ |
| Edit ticket subject/body | own + open only | ✅ | ✅ |

Checks run server-side on **every** request (`requireAuth` / `requireRole` /
`resolveTicket`); the UI merely hides controls it was not allowed to use anyway
(the E2E asserts the claim button is absent from customer DOM — BUG-002).

## 4. Object-level access (IDOR) & the 404 policy

`resolveTicket()` loads the row and compares `requester_id` to the caller (staff pass by
role). Anyone who may not see a ticket receives **404, not 403**, on detail, comments,
events, patch, comment-post and list searches — so UUIDs cannot be probed for existence.
Lists and dashboards are scoped in SQL (`requester_id = $caller` for customers), not by
post-filtering, so foreign rows never even leave the database.

Two deliberate uniformities:

- `POST /tickets/:id/claim` role-gates **before** ownership: a customer always receives
  the same 403 for every id (own/foreign/unknown) — zero signal (asserted in S-12).
- The staff directory returns `{id, displayName}` only — no emails, no customers.

## 5. Internal-note privacy (multi-surface)

An agent-only note must not be inferable from any customer-visible surface:

- comments list: `AND c.is_internal = false` for non-staff;
- activity list: `AND type <> 'note_added'` for non-staff (event metadata would leak
  the note's existence even without its body);
- list & detail payloads: staff-only counters (`note_count`) and `assignee_email` are
  **deleted server-side** before serialisation;
- creating an `isInternal` comment as a customer → **403**;
- dashboard `recent` rows never carry comment bodies at all.

Verified by S-14 (5 surfaces × 2 roles) and by the E2E customer checks.

## 6. Input handling & injection

- Every SQL statement is **parameterised** (`pg`); identifiers are never interpolated
  from input; dynamic SET lists are built from a fixed column whitelist.
- Zod validation on body, query and params for every route (length, enum, uuid,
  pagination caps); failures → 400 with per-field `details` (no stack traces).
- JSON body cap **100 kB** → 413; malformed JSON → 400; unexpected errors → logged
  server-side, returned as generic `internal_error` 500.
- Search input (`q`) is bound as an ILIKE parameter; wildcards inside user input only
  widen their own search, never structure.

## 7. Transport & browser hardening (verified on the production process)

- Helmet CSP: `default-src 'self'`, `script-src 'self'` (**no unsafe-inline in
  production**), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`,
  `connect-src 'self'`, strict `form-action`; dev adds inline scripts for Vite only.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`,
  `Referrer-Policy: no-referrer`, HSTS in production, `X-Powered-By` removed.
- SPA responses: `Cache-Control: no-store` for `index.html`; hashed assets cached 1 h.
- Cookies: httpOnly + SameSite=Lax + Secure (prod). No tokens in `localStorage`; the
  client keeps only the server's user object in memory and re-fetches `/auth/me`.

## 8. Data protection

- `.env` is gitignored (`git check-ignore` verified); `.env.example` contains
  placeholders only; `SESSION_SECRET` must be ≥ 32 chars (zod-enforced at boot).
- No password hash or session material appears in any response (asserted by tests S-18,
  A-09 and the E2E DOM scan for `password_hash|scrypt$`).

## 9. Residual risk / deliberate limits

See `known-issues.md`: no password-reset flow (no email provider in scope), in-memory
rate-limit store (per process — restart resets windows), no attachment scanning (no file
uploads), no account-lockout beyond the IP+email limiter.
