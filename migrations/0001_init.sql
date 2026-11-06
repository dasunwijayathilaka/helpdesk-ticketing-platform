-- Help Desk & Ticketing — initial schema
-- Domain: users (admin/agent/customer) -> tickets -> comments + activity events,
-- with server-enforced visibility (requester + agents only), claim atomicity,
-- status lifecycle and internal-note privacy.

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename   text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin','agent','customer')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

-- Only the SHA-256 hash of a session token is ever stored; the raw token lives
-- in the client's httpOnly cookie and never touches the database.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

-- Human-facing ticket reference (displayed as HD-1001, HD-1002, ...).
CREATE SEQUENCE ticket_number_seq START 1001;

-- Lifecycle: open -> in_progress -> resolved -> closed (reopening allowed for
-- agents/admins). resolved_at is maintained by the service layer and checked
-- here so a resolved/closed row can never exist without its timestamp.
CREATE TABLE tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_no    bigint NOT NULL DEFAULT nextval('ticket_number_seq'),
  requester_id uuid NOT NULL REFERENCES users(id),
  assignee_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  category     text NOT NULL DEFAULT 'other'
               CHECK (category IN ('bug','question','feature','billing','access','other')),
  priority     text NOT NULL DEFAULT 'normal'
               CHECK (priority IN ('low','normal','high','urgent')),
  status       text NOT NULL DEFAULT 'open'
               CHECK (status IN ('open','in_progress','resolved','closed')),
  resolved_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(subject) BETWEEN 3 AND 160),
  CHECK (char_length(body) BETWEEN 3 AND 8000),
  CHECK (status IN ('open','in_progress') OR resolved_at IS NOT NULL)
);
CREATE UNIQUE INDEX tickets_no_unique ON tickets (ticket_no);
CREATE INDEX tickets_requester_idx ON tickets (requester_id, created_at DESC);
CREATE INDEX tickets_assignee_idx ON tickets (assignee_id, status);
CREATE INDEX tickets_status_idx ON tickets (status, priority, updated_at DESC);
CREATE INDEX tickets_updated_idx ON tickets (updated_at DESC);
-- Work queue: open work that has nobody on it.
CREATE INDEX tickets_unassigned_idx ON tickets (created_at)
  WHERE assignee_id IS NULL AND status IN ('open','in_progress');

-- Public replies and agent-only internal notes share one table; the visibility
-- rule (customers never see is_internal rows) is enforced on every read path.
CREATE TABLE ticket_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        text NOT NULL,
  is_internal boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(body) BETWEEN 1 AND 8000)
);
CREATE INDEX ticket_comments_ticket_idx ON ticket_comments (ticket_id, created_at);

-- Append-only audit trail of what happened to a ticket and who did it.
CREATE TABLE ticket_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  type       text NOT NULL
             CHECK (type IN ('created','commented','note_added','status_changed','priority_changed','assigned')),
  from_value text,
  to_value   text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_id, created_at);
