import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { validate } from '../../lib/validate';
import {
  ALLOWED_TRANSITIONS,
  isStaffRole,
  resolveTicket,
  type TicketStatus
} from '../../lib/access';
import { requireAuth, requireRole } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');

const statusEnum = z.enum(['open', 'in_progress', 'resolved', 'closed']);
const priorityEnum = z.enum(['low', 'normal', 'high', 'urgent']);
const categoryEnum = z.enum(['bug', 'question', 'feature', 'billing', 'access', 'other']);

const createSchema = z.object({
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(160),
  body: z.string().trim().min(3, 'Description must be at least 3 characters').max(8000),
  category: categoryEnum.default('other'),
  priority: priorityEnum.default('normal')
});

const listQuery = paginationQuery.extend({
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  category: categoryEnum.optional(),
  q: z.string().trim().max(120).optional(),
  scope: z.enum(['all', 'mine', 'unassigned']).default('all')
});

const updateSchema = z
  .object({
    subject: z.string().trim().min(3).max(160).optional(),
    body: z.string().trim().min(3).max(8000).optional(),
    category: categoryEnum.optional(),
    priority: priorityEnum.optional(),
    status: statusEnum.optional(),
    assigneeId: uuid.nullable().optional()
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided'
  });

const commentSchema = z.object({
  body: z.string().trim().min(1, 'Comment cannot be empty').max(8000),
  isInternal: z.boolean().default(false)
});

const STAFF_ONLY_FIELDS = ['category', 'priority', 'status', 'assigneeId'] as const;

const LIST_SELECT = `
  SELECT t.id, t.ticket_no, t.subject, t.category, t.priority, t.status, t.resolved_at,
         t.created_at, t.updated_at, t.requester_id, t.assignee_id,
         r.display_name AS requester_name, r.email AS requester_email,
         a.display_name AS assignee_name,
         (SELECT count(*)::int FROM ticket_comments c
           WHERE c.ticket_id = t.id AND c.is_internal = false) AS comment_count,
         (SELECT count(*)::int FROM ticket_comments c
           WHERE c.ticket_id = t.id AND c.is_internal = true) AS note_count
    FROM tickets t
    JOIN users r ON r.id = t.requester_id
    LEFT JOIN users a ON a.id = t.assignee_id`;

const DETAIL_SELECT = `
  SELECT t.id, t.ticket_no, t.subject, t.body, t.category, t.priority, t.status, t.resolved_at,
         t.created_at, t.updated_at, t.requester_id, t.assignee_id,
         r.display_name AS requester_name, r.email AS requester_email,
         a.display_name AS assignee_name, a.email AS assignee_email,
         (SELECT count(*)::int FROM ticket_comments c
           WHERE c.ticket_id = t.id AND c.is_internal = false) AS comment_count,
         (SELECT count(*)::int FROM ticket_comments c
           WHERE c.ticket_id = t.id AND c.is_internal = true) AS note_count
    FROM tickets t
    JOIN users r ON r.id = t.requester_id
    LEFT JOIN users a ON a.id = t.assignee_id
   WHERE t.id = $1`;

/** Fields a customer must never receive: agent contact details and note counts. */
function stripStaffFields<T extends Record<string, unknown>>(row: T, isStaff: boolean): T {
  if (isStaff) return row;
  delete row.assignee_email;
  delete row.note_count;
  return row;
}

async function detail(id: string, isStaff: boolean): Promise<Record<string, unknown>> {
  const result = await query<Record<string, unknown>>(DETAIL_SELECT, [id]);
  const row = result.rows[0];
  if (!row) throw notFound('Ticket not found');
  return stripStaffFields(row, isStaff);
}

export const ticketsRouter = Router();

/**
 * Tickets visible to the caller: customers see only tickets they opened;
 * agents/admins see the whole queue (or their own / unassigned via scope).
 */
ticketsRouter.get('/tickets', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const user = req.user!;
  // validate() replaced req.query with the parsed object; Express 5 types it as ParsedQs.
  const q = req.query as unknown as z.infer<typeof listQuery>;
  const staff = isStaffRole(user.role);

  const where: string[] = [];
  const params: unknown[] = [];
  const add = (clause: (n: number) => string, value: unknown) => {
    params.push(value);
    where.push(clause(params.length));
  };

  if (!staff) {
    add((n) => `t.requester_id = $${n}`, user.id);
  } else if (q.scope === 'mine') {
    add((n) => `t.assignee_id = $${n}`, user.id);
  } else if (q.scope === 'unassigned') {
    where.push('t.assignee_id IS NULL');
  }
  if (q.status) add((n) => `t.status = $${n}`, q.status);
  if (q.priority) add((n) => `t.priority = $${n}`, q.priority);
  if (q.category) add((n) => `t.category = $${n}`, q.category);
  if (q.q) {
    params.push(`%${q.q}%`);
    const n = params.length;
    where.push(`(t.subject ILIKE $${n} OR t.body ILIKE $${n})`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countResult = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM tickets t ${whereSql}`,
    params
  );
  const total = countResult.rows[0]?.count ?? 0;

  params.push(q.pageSize, offset(q));
  const list = await query<Record<string, unknown>>(
    `${LIST_SELECT} ${whereSql} ORDER BY t.updated_at DESC, t.ticket_no DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const rows = list.rows.map((row) => stripStaffFields(row, staff));
  res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, total) });
});

/** Any signed-in user can open a ticket; they become the requester. */
ticketsRouter.post('/tickets', requireAuth, validate({ body: createSchema }), async (req, res) => {
  const user = req.user!;
  const body = req.body as z.infer<typeof createSchema>;

  const ticketId = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO tickets (requester_id, subject, body, category, priority)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [user.id, body.subject, body.body, body.category, body.priority]
    );
    const id = inserted.rows[0].id;
    await client.query(
      `INSERT INTO ticket_events (ticket_id, actor_id, type, to_value) VALUES ($1, $2, 'created', 'open')`,
      [id, user.id]
    );
    return id;
  });

  res.status(201).json({ data: await detail(ticketId, isStaffRole(user.role)) });
});

ticketsRouter.get(
  '/tickets/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const access = await resolveTicket(query, id, req.user!);
    res.json({ data: await detail(id, access.isStaff) });
  }
);

/**
 * Customers may edit their own ticket's subject/description while it is open
 * work; triage fields (status, priority, category, assignment) are staff-only.
 * Status moves follow the lifecycle in ALLOWED_TRANSITIONS.
 */
ticketsRouter.patch(
  '/tickets/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: updateSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const access = await resolveTicket(query, id, user);
    const body = req.body as Partial<z.infer<typeof updateSchema>> & Record<string, unknown>;

    if (!access.isStaff && STAFF_ONLY_FIELDS.some((field) => body[field] !== undefined)) {
      throw forbidden('Only support staff can change status, priority, category or assignment');
    }
    if (
      !access.isStaff &&
      (body.subject !== undefined || body.body !== undefined) &&
      (access.ticket.status === 'resolved' || access.ticket.status === 'closed')
    ) {
      throw conflict('Resolved or closed tickets can no longer be edited');
    }

    const fromStatus = access.ticket.status;
    if (body.status !== undefined && body.status !== fromStatus) {
      if (!ALLOWED_TRANSITIONS[fromStatus].includes(body.status as TicketStatus)) {
        throw conflict(`Cannot move a ticket from ${fromStatus} to ${body.status}`);
      }
    }

    let assigneeName: string | null = null;
    if (body.assigneeId !== undefined && body.assigneeId !== null) {
      const assignee = await query<{ display_name: string }>(
        `SELECT display_name FROM users WHERE id = $1 AND role IN ('admin','agent') AND is_active = true`,
        [body.assigneeId]
      );
      if (assignee.rows.length === 0) throw badRequest('Assignee must be an active support agent');
      assigneeName = assignee.rows[0].display_name;
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (body.subject !== undefined) add('subject', body.subject);
    if (body.body !== undefined) add('body', body.body);
    if (body.category !== undefined) add('category', body.category);
    if (body.priority !== undefined) add('priority', body.priority);
    if (body.assigneeId !== undefined) add('assignee_id', body.assigneeId);

    if (body.status !== undefined && body.status !== fromStatus) {
      add('status', body.status);
      if (body.status === 'resolved') add('resolved_at', new Date().toISOString());
      // Reopening a resolved/closed ticket clears the old resolution timestamp.
      if (body.status === 'open' || body.status === 'in_progress') add('resolved_at', null);
    }
    if (sets.length === 0) {
      throw conflict(
        body.status !== undefined
          ? `Ticket is already ${String(body.status).replace('_', ' ')}`
          : 'No fields to update'
      );
    }
    sets.push('updated_at = now()');
    params.push(id);

    await withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE tickets SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING id`,
        params as never
      );
      if ((updated.rowCount ?? 0) === 0) throw notFound('Ticket not found');

      if (body.status !== undefined && body.status !== fromStatus) {
        await client.query(
          `INSERT INTO ticket_events (ticket_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'status_changed', $3, $4)`,
          [id, user.id, fromStatus, body.status]
        );
      }
      if (body.priority !== undefined && body.priority !== access.ticket.priority) {
        await client.query(
          `INSERT INTO ticket_events (ticket_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'priority_changed', $3, $4)`,
          [id, user.id, access.ticket.priority, body.priority]
        );
      }
      if (body.assigneeId !== undefined && body.assigneeId !== access.ticket.assignee_id) {
        await client.query(
          `INSERT INTO ticket_events (ticket_id, actor_id, type, to_value)
           VALUES ($1, $2, 'assigned', $3)`,
          [id, user.id, assigneeName]
        );
      }
    });

    res.json({ data: await detail(id, access.isStaff) });
  }
);

/**
 * Atomically take an unassigned open ticket. The single UPDATE with
 * `assignee_id IS NULL` in its predicate is what makes concurrent claims
 * safe: exactly one caller wins, everyone else gets 409.
 */
ticketsRouter.post(
  '/tickets/:id/claim',
  requireAuth,
  requireRole('agent', 'admin'),
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    await resolveTicket(query, id, user);

    const claimed = await query(
      `UPDATE tickets SET assignee_id = $1, updated_at = now()
        WHERE id = $2 AND assignee_id IS NULL AND status IN ('open','in_progress')
        RETURNING id`,
      [user.id, id]
    );
    if ((claimed.rowCount ?? 0) === 1) {
      await query(
        `INSERT INTO ticket_events (ticket_id, actor_id, type, to_value) VALUES ($1, $2, 'assigned', $3)`,
        [id, user.id, user.displayName]
      );
      res.json({ data: await detail(id, true) });
      return;
    }

    // The claim lost a race (or the ticket moved) - re-read the row rather
    // than trusting the snapshot resolved above, which may be stale by now.
    const fresh = await query<{ assignee_id: string | null; status: TicketStatus }>(
      'SELECT assignee_id, status FROM tickets WHERE id = $1',
      [id]
    );
    const current = fresh.rows[0];
    if (!current) throw notFound('Ticket not found');
    if (current.assignee_id === user.id) {
      // Already ours - idempotent success so a retried claim is not an error.
      res.json({ data: await detail(id, true) });
      return;
    }
    if (current.assignee_id !== null) throw conflict('This ticket is already assigned');
    throw conflict('Resolved or closed tickets cannot be claimed');
  }
);

ticketsRouter.get(
  '/tickets/:id/comments',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const access = await resolveTicket(query, id, req.user!);
    const result = await query(
      `SELECT c.id, c.ticket_id, c.author_id, c.body, c.is_internal, c.created_at,
              u.display_name AS author_name, u.role AS author_role
         FROM ticket_comments c
         JOIN users u ON u.id = c.author_id
        WHERE c.ticket_id = $1 ${access.isStaff ? '' : 'AND c.is_internal = false'}
        ORDER BY c.created_at ASC`,
      [id]
    );
    res.json({ data: result.rows });
  }
);

ticketsRouter.post(
  '/tickets/:id/comments',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: commentSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const access = await resolveTicket(query, id, user);
    const body = req.body as z.infer<typeof commentSchema>;

    if (body.isInternal && !access.isStaff) {
      throw forbidden('Internal notes are reserved for support staff');
    }
    if (access.ticket.status === 'closed') {
      throw conflict('This ticket is closed. Reopen it to continue the conversation.');
    }

    const commentId = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [id, user.id, body.body, body.isInternal]
      );
      await client.query(
        `INSERT INTO ticket_events (ticket_id, actor_id, type) VALUES ($1, $2, $3)`,
        [id, user.id, body.isInternal ? 'note_added' : 'commented']
      );
      await client.query('UPDATE tickets SET updated_at = now() WHERE id = $1', [id]);
      return inserted.rows[0].id;
    });

    const created = await query(
      `SELECT c.id, c.ticket_id, c.author_id, c.body, c.is_internal, c.created_at,
              u.display_name AS author_name, u.role AS author_role
         FROM ticket_comments c JOIN users u ON u.id = c.author_id
        WHERE c.id = $1`,
      [commentId]
    );
    res.status(201).json({ data: created.rows[0] });
  }
);

/**
 * Activity trail. Internal-note events are hidden from customers so the mere
 * existence of agent-only notes cannot leak through the audit log.
 */
ticketsRouter.get(
  '/tickets/:id/events',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const access = await resolveTicket(query, id, req.user!);
    const result = await query(
      `SELECT e.id, e.ticket_id, e.actor_id, e.type, e.from_value, e.to_value, e.created_at,
              u.display_name AS actor_name
         FROM ticket_events e
         LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.ticket_id = $1 ${access.isStaff ? '' : "AND e.type <> 'note_added'"}
        ORDER BY e.created_at ASC`,
      [id]
    );
    res.json({ data: result.rows });
  }
);
