import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import {
  ErrorBanner,
  Field,
  LoadingBlock,
  SuccessBanner,
  priorityBadge,
  statusBadge
} from '../components/ui';
import {
  CATEGORY_LABELS,
  PRIORITIES,
  PRIORITY_LABELS,
  STATUSES,
  type AgentOption,
  type TicketComment,
  type TicketDetail,
  type TicketEvent,
  type TicketStatus
} from '../types';

/** Mirror of the server-side lifecycle rules; the server still validates every move. */
const ALLOWED: Record<TicketStatus, TicketStatus[]> = {
  open: ['in_progress', 'resolved'],
  in_progress: ['open', 'resolved'],
  resolved: ['open', 'in_progress', 'closed'],
  closed: ['open']
};

const EVENT_TEXT: Record<string, (e: TicketEvent) => string> = {
  created: () => 'opened this ticket',
  commented: () => 'added a reply',
  note_added: () => 'added an internal note',
  status_changed: (e) => `changed status from ${e.from_value?.replace('_', ' ')} to ${e.to_value?.replace('_', ' ')}`,
  priority_changed: (e) => `changed priority from ${e.from_value} to ${e.to_value}`,
  assigned: (e) => (e.to_value ? `assigned this ticket to ${e.to_value}` : 'removed the assignment')
};

function formatWhen(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export default function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const staff = user!.role === 'agent' || user!.role === 'admin';

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [comments, setComments] = useState<TicketComment[]>([]);
  const [events, setEvents] = useState<TicketEvent[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [internal, setInternal] = useState(false);

  const reload = useCallback(async () => {
    const [t, c, e] = await Promise.all([
      api.get<TicketDetail>(`/api/tickets/${id}`),
      api.list<TicketComment>(`/api/tickets/${id}/comments`),
      api.list<TicketEvent>(`/api/tickets/${id}/events`)
    ]);
    setTicket(t);
    setComments(c.data);
    setEvents(e.data);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([reload(), staff ? api.get<AgentOption[]>('/api/auth/agents') : Promise.resolve([])])
      .then(([, agentList]) => {
        if (!cancelled && staff) setAgents(agentList);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [reload, staff]);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await reload();
      setNotice(message);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const patch = (body: Record<string, unknown>, message: string) =>
    run(() => api.patch(`/api/tickets/${id}`, body), message);

  const claim = () => run(() => api.post(`/api/tickets/${id}/claim`), 'Ticket assigned to you.');

  const onComment = async (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.post(`/api/tickets/${id}/comments`, { body, isInternal: internal });
      setDraft('');
      setInternal(false);
      await reload();
      setNotice('Reply posted.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (error && !ticket) return <ErrorBanner message={error} />;
  if (!ticket) return <LoadingBlock label="Loading ticket" />;

  const nextStatuses = staff ? ALLOWED[ticket.status] : [];
  const isClosed = ticket.status === 'closed';
  const claimable = staff && ticket.assignee_id === null && ticket.status !== 'resolved' && !isClosed;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            <Link to="/tickets">Tickets</Link> / <span className="mono">HD-{ticket.ticket_no}</span>
          </p>
          <h1 style={{ marginBottom: 6 }}>{ticket.subject}</h1>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {statusBadge(ticket.status)}
            {priorityBadge(ticket.priority)}
            <span className="badge badge-muted">{CATEGORY_LABELS[ticket.category]}</span>
            {ticket.assignee_name ? (
              <span className="muted">Assigned to {ticket.assignee_name}</span>
            ) : (
              <span className="badge badge-warning">unassigned</span>
            )}
          </div>
        </div>
        <div className="table-actions">
          {staff && claimable && (
            <button
              className="btn btn-primary btn-sm"
              id="btn-claim"
              disabled={busy}
              onClick={() => void claim()}
            >
              Claim ticket
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={notice} onDismiss={() => setNotice('')} />

      <div className="grid-2">
        <div>
          <div className="card">
            <div className="card-header">
              <h2>Description</h2>
            </div>
            <p style={{ whiteSpace: 'pre-wrap' }}>{ticket.body}</p>
            <div className="detail-grid" style={{ marginTop: 14 }}>
              <div className="detail-item">
                <span className="detail-label">Requester</span>
                {ticket.requester_name}
                <div className="cell-sub">{ticket.requester_email}</div>
              </div>
              <div className="detail-item">
                <span className="detail-label">Opened</span>
                {formatWhen(ticket.created_at)}
              </div>
              <div className="detail-item">
                <span className="detail-label">Last activity</span>
                {formatWhen(ticket.updated_at)}
              </div>
              {ticket.resolved_at && (
                <div className="detail-item">
                  <span className="detail-label">Resolved</span>
                  {formatWhen(ticket.resolved_at)}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2>Conversation</h2>
              <span className="muted">{comments.length} messages</span>
            </div>
            {comments.length === 0 && <p className="muted">No replies yet.</p>}
            <div className="detail-list">
              {comments.map((c) => (
                <div key={c.id} className="detail-item" style={c.is_internal ? { borderLeft: '3px solid var(--warning)' } : undefined}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong>{c.author_name}</strong>
                    <span className="badge badge-muted">{c.author_role}</span>
                    {c.is_internal && <span className="badge badge-warning">internal note</span>}
                    <span className="muted" style={{ fontSize: '0.8rem' }}>
                      {formatWhen(c.created_at)}
                    </span>
                  </div>
                  <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{c.body}</p>
                </div>
              ))}
            </div>

            {isClosed ? (
              <p className="muted" id="closed-hint">
                This ticket is closed. Reopen it to continue the conversation.
              </p>
            ) : (
              <form onSubmit={onComment} style={{ marginTop: 14 }}>
                <Field label={internal ? 'Internal note' : 'Reply'} htmlFor="comment-body">
                  <textarea
                    id="comment-body"
                    rows={4}
                    maxLength={8000}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      internal
                        ? 'Visible to agents and admins only…'
                        : 'Write a reply to the conversation…'
                    }
                  />
                </Field>
                {staff && (
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                    <input
                      id="comment-internal"
                      type="checkbox"
                      checked={internal}
                      onChange={(e) => setInternal(e.target.checked)}
                    />
                    Internal note (hidden from the customer)
                  </label>
                )}
                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" id="btn-post-reply" disabled={busy || !draft.trim()}>
                    {busy ? 'Posting…' : 'Post reply'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <div>
          {staff && (
            <div className="card">
              <div className="card-header">
                <h2>Triage</h2>
              </div>
              <div className="form-grid">
                <Field label="Status" htmlFor="status-select">
                  <select
                    id="status-select"
                    value={ticket.status}
                    disabled={busy || nextStatuses.length === 0}
                    onChange={(e) => {
                      const next = e.target.value as TicketStatus;
                      if (next !== ticket.status) void patch({ status: next }, `Status changed to ${next.replace('_', ' ')}.`);
                    }}
                  >
                    <option value={ticket.status}>{ticket.status.replace('_', ' ')}</option>
                    {nextStatuses.map((s) => (
                      <option key={s} value={s}>
                        → {s.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Priority" htmlFor="priority-select">
                  <select
                    id="priority-select"
                    value={ticket.priority}
                    disabled={busy}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next !== ticket.priority) void patch({ priority: next }, `Priority changed to ${next}.`);
                    }}
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Assignee" htmlFor="assignee-select" hint="Only agents and admins can be assigned">
                <select
                  id="assignee-select"
                  value={ticket.assignee_id ?? ''}
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.value || null;
                    void patch({ assigneeId: next }, next ? 'Ticket reassigned.' : 'Assignment removed.');
                  }}
                >
                  <option value="">Unassigned</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="hint">
                Allowed moves from <strong>{ticket.status.replace('_', ' ')}</strong>:{' '}
                {nextStatuses.length > 0 ? nextStatuses.map((s) => s.replace('_', ' ')).join(', ') : 'none — reopen first'}
              </p>
            </div>
          )}

          <div className="card">
            <div className="card-header">
              <h2>Activity</h2>
            </div>
            <div className="steps-list">
              {events.map((e) => (
                <div key={e.id}>
                  <strong>{e.actor_name ?? 'Someone'}</strong>{' '}
                  {EVENT_TEXT[e.type]?.(e) ?? e.type}{' '}
                  <span className="muted">· {formatWhen(e.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
