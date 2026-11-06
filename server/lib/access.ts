import type { QueryResult, QueryResultRow } from 'pg';
import { notFound } from './errors';

/**
 * Anything that can run parameterised SQL: the pool-level helper in db/pool.ts
 * or a transaction client.
 */
export type QueryFn = <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
) => Promise<QueryResult<T>>;

export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketCategory = 'bug' | 'question' | 'feature' | 'billing' | 'access' | 'other';

export const TICKET_STATUSES: TicketStatus[] = ['open', 'in_progress', 'resolved', 'closed'];
export const TICKET_PRIORITIES: TicketPriority[] = ['low', 'normal', 'high', 'urgent'];
export const TICKET_CATEGORIES: TicketCategory[] = ['bug', 'question', 'feature', 'billing', 'access', 'other'];

/** Legal lifecycle moves. Resolved/closed tickets must go back through open work. */
export const ALLOWED_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ['in_progress', 'resolved'],
  in_progress: ['open', 'resolved'],
  resolved: ['open', 'in_progress', 'closed'],
  closed: ['open']
};

export interface TicketRow {
  id: string;
  ticket_no: number;
  requester_id: string;
  assignee_id: string | null;
  subject: string;
  body: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketAccess {
  ticket: TicketRow;
  /** Agents and admins — the only callers allowed to triage. */
  isStaff: boolean;
  /** The customer who opened the ticket. */
  isRequester: boolean;
}

/**
 * Resolves a ticket and the caller's relationship to it.
 *
 * The rule this exists to enforce: a ticket is visible only to the customer
 * who opened it and to support staff (agents/admins). Anyone else gets 404
 * rather than 403, so ticket ids cannot be probed for existence.
 */
export async function resolveTicket(
  db: QueryFn,
  ticketId: string,
  user: { id: string; role: string }
): Promise<TicketAccess> {
  const result = await db<TicketRow>(
    `SELECT id, ticket_no, requester_id, assignee_id, subject, body, category, priority, status,
            resolved_at, created_at, updated_at
       FROM tickets WHERE id = $1`,
    [ticketId]
  );
  const ticket = result.rows[0];
  if (!ticket) throw notFound('Ticket not found');

  const isStaff = user.role === 'agent' || user.role === 'admin';
  const isRequester = ticket.requester_id === user.id;
  if (!isStaff && !isRequester) throw notFound('Ticket not found');
  return { ticket, isStaff, isRequester };
}

export function isStaffRole(role: string): boolean {
  return role === 'agent' || role === 'admin';
}
