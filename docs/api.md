# API Reference — Help Desk & Ticketing

Base URL: `/api` · All responses use envelopes:

- Success: `{ "data": <payload>, "meta"?: { page, pageSize, total, totalPages } }`
- Error: `{ "error": { "code", "message", "details"?: [{ path, message }] } }`

**Conventions**

- Authentication is an httpOnly, SameSite=Lax session cookie (`help07_sid`). No tokens in JS.
- Every mutation (`POST`/`PATCH`/`PUT`/`DELETE`) requires the custom header
  `X-Requested-With: XMLHttpRequest`, and an `Origin`, when present, must match the host.
- UUIDs are validated: malformed → **400** `Invalid id`; well-formed but invisible/unknown →
  **404** (never a 403 that would confirm existence).
- `role` values: `admin`, `agent`, `customer`. *Staff* below = agent or admin.

## Health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | none | `{ status: "ok", service: "helpdesk-ticketing" }` |

## Auth & users — `/api/auth`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/login` | none | `{ email, password }` → 201 + safe user + sets cookie. Generic 401 for wrong user **or** password; deactivated account → 403; per (IP+email) limiter → 429 |
| POST | `/logout` | session | Destroys the session, clears the cookie (always 200) |
| GET | `/me` | session | Current safe user |
| GET | `/users` | admin | All users (`id, email, displayName, role, isActive`) — never `password_hash` |
| POST | `/users` | admin | `{ email, password≥8, displayName, role }` → 201; duplicate email → 409 |
| PATCH | `/users/:id` | admin | Any of `{ displayName, role, isActive, password }`; empty body → 400. Self-deactivate / self-re-role → 400. `isActive:false` also revokes all sessions |
| GET | `/agents` | staff | Active staff for the assignee picker: `{ id, displayName }` only (no emails, no customers) |

## Tickets — `/api/tickets`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/tickets` | session | Paginated list. Query: `page`, `pageSize` (≤100), `status`, `priority`, `category`, `q` (ILIKE over subject+body), `scope` (staff: `all`\|`mine`\|`unassigned`, default `all`). Customers are always scoped to their own tickets; `note_count`/`assignee_email` are stripped for them. Order: `updated_at DESC, ticket_no DESC` |
| POST | `/tickets` | session | `{ subject 3–160, body 3–8000, category?, priority? }` → 201 detail. Caller becomes requester; `created` event recorded |
| GET | `/tickets/:id` | requester or staff | Full detail incl. `requester_email`, `comment_count` (public only), staff-only `note_count` + `assignee_email` |
| PATCH | `/tickets/:id` | requester or staff | Customers: `subject`/`body` only, while status is open/in-progress (else 409). Staff additionally: `category`, `priority`, `status`, `assigneeId` (nullable; must be an active staff user else 400). Status moves validated against the lifecycle (illegal/same → 409). Events: `status_changed`, `priority_changed`, `assigned` |
| POST | `/tickets/:id/claim` | staff | Atomically assign an open/in-progress unassigned ticket to the caller. Won → 200 + one `assigned` event; already yours → 200 (idempotent); someone else's → 409; resolved/closed → 409. Customers → 403 for every id (role gate first, so no existence signal) |
| GET | `/tickets/:id/comments` | requester or staff | Chronological. Customers receive public replies only; staff also see `is_internal` notes |
| POST | `/tickets/:id/comments` | requester or staff | `{ body 1–8000, isInternal? }` → 201. `isInternal` by a customer → 403; comment on a **closed** ticket → 409; adds a `commented`/`note_added` event and bumps `updated_at` |
| GET | `/tickets/:id/events` | requester or staff | Activity trail (`created`, `commented`, `note_added`, `status_changed`, `priority_changed`, `assigned`) with `actor_name`, `from_value`, `to_value`. Customers never receive `note_added` rows |

**Status lifecycle** (enforced server-side):

```
open ──▶ in_progress ──▶ resolved ──▶ closed
  ▲          │   ▲           │           │
  └──────────┘   └───────────┘           │
  └──────────────────────────────────────┘   (reopen clears resolved_at)
```

Anything else (`open → closed`, `closed → resolved`, moving to the current status, …) → **409**.

## Dashboard — `/api/dashboard`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/dashboard` | session | `{ scope, counts, priority, category, recent[≤8], workload? }` |

- `scope`: `all` (staff) or `mine` (customers — their tickets only).
- `counts`: `total, open, in_progress, resolved, closed, unassigned` (unassigned = no assignee
  *and* still open work), `urgent` (active urgent), plus `mine` (active tickets assigned to
  the caller) — staff only.
- `priority` / `category`: scoped `GROUP BY` counts with zero-filled keys.
- `workload`: staff only — per active agent `{ id, displayName, open, total }`.

## Error codes

| Status | Code | When |
| --- | --- | --- |
| 400 | `bad_request` | Zod validation (with `details`), malformed JSON, 413-sized body is instead `payload_too_large`, non-staff assignee, empty update |
| 401 | `unauthorized` | No/invalid session; generic login failure |
| 403 | `forbidden` | CSRF failures, role gates (customer attempting triage, non-admin user admin, internal flag by customer) |
| 404 | `not_found` | Invisible or unknown ticket/user; unknown route |
| 409 | `conflict` | Illegal lifecycle move, repeat move, claim lost, conversation on a closed ticket, resolved-ticket edit, duplicate email |
| 429 | `rate_limited` | Login limiter (10 / 15 min per IP+email) or API limiter (600 / min) |
| 500 | `internal_error` | Unexpected — details logged server-side only |
