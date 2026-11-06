import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, type PageMeta } from '../api';
import { useAuth } from '../auth';
import { EmptyState, ErrorBanner, LoadingBlock, Pagination, priorityBadge, statusBadge } from '../components/ui';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUSES,
  CATEGORIES,
  PRIORITIES,
  type TicketListItem
} from '../types';

const EMPTY_META: PageMeta = { page: 1, pageSize: 20, total: 0, totalPages: 1 };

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

export default function TicketsPage() {
  const { user } = useAuth();
  const staff = user!.role === 'agent' || user!.role === 'admin';
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<TicketListItem[] | null>(null);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  const [error, setError] = useState('');

  const status = params.get('status') ?? '';
  const priority = params.get('priority') ?? '';
  const category = params.get('category') ?? '';
  const scope = params.get('scope') ?? 'all';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? '1');
  const [searchDraft, setSearchDraft] = useState(q);

  const update = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (!('page' in patch)) next.delete('page');
      setParams(next);
    },
    [params, setParams]
  );

  useEffect(() => {
    let cancelled = false;
    const query = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (status) query.set('status', status);
    if (priority) query.set('priority', priority);
    if (category) query.set('category', category);
    if (q) query.set('q', q);
    if (staff && scope !== 'all') query.set('scope', scope);

    api
      .list<TicketListItem>('/api/tickets?' + query.toString())
      .then(({ data, meta: m }) => {
        if (!cancelled) {
          setRows(data);
          setMeta(m);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [status, priority, category, scope, q, page, staff]);

  const onSearch = (event: React.FormEvent) => {
    event.preventDefault();
    update({ q: searchDraft.trim() });
  };

  if (error && !rows) return <ErrorBanner message={error} />;
  if (!rows) return <LoadingBlock label="Loading tickets" />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Tickets</h1>
          <p className="muted">
            {staff ? 'Every ticket in the system — filter by status, priority or your own queue.' : 'Tickets you have opened with the support team.'}
          </p>
        </div>
        <div className="table-actions">
          <Link className="btn btn-primary" to="/tickets/new" id="btn-new-ticket">
            + New ticket
          </Link>
        </div>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="card">
        <div className="filters">
          <form className="inline-form" onSubmit={onSearch} role="search">
            <input
              id="filter-search"
              type="search"
              placeholder="Search subject or description…"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              aria-label="Search tickets"
            />
            <button className="btn btn-ghost btn-sm" type="submit">
              Search
            </button>
          </form>
          <select
            id="filter-status"
            aria-label="Filter by status"
            value={status}
            onChange={(e) => update({ status: e.target.value })}
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
          <select
            id="filter-priority"
            aria-label="Filter by priority"
            value={priority}
            onChange={(e) => update({ priority: e.target.value })}
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
          <select
            id="filter-category"
            aria-label="Filter by category"
            value={category}
            onChange={(e) => update({ category: e.target.value })}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
          {staff && (
            <select
              id="filter-scope"
              aria-label="Filter by assignment"
              value={scope}
              onChange={(e) => update({ scope: e.target.value })}
            >
              <option value="all">Everyone's tickets</option>
              <option value="mine">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
            </select>
          )}
          <button
            className="btn btn-ghost btn-sm"
            id="btn-clear-filters"
            type="button"
            onClick={() => setParams(new URLSearchParams())}
            disabled={!status && !priority && !category && !q && scope === 'all'}
          >
            Clear
          </button>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            title="No tickets match"
            hint="Adjust the filters, or open a new ticket to get help started."
            action={
              <Link className="btn btn-primary" to="/tickets/new">
                + New ticket
              </Link>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Ticket</th>
                  {staff && <th>Requester</th>}
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Assignee</th>
                  <th>Updated</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} data-status={t.status} data-priority={t.priority}>
                    <td className="cell-title">
                      <span className="mono muted">HD-{t.ticket_no}</span>{' '}
                      <Link to={`/tickets/${t.id}`}>{t.subject}</Link>
                      <div className="cell-sub">
                        {CATEGORY_LABELS[t.category]} · {t.comment_count}{' '}
                        {t.comment_count === 1 ? 'reply' : 'replies'}
                        {staff && t.note_count ? ` · ${t.note_count} internal` : ''}
                      </div>
                    </td>
                    {staff && <td>{t.requester_name}</td>}
                    <td>{statusBadge(t.status)}</td>
                    <td>{priorityBadge(t.priority)}</td>
                    <td>{t.assignee_name ?? <span className="badge badge-warning">unassigned</span>}</td>
                    <td className="muted">{formatWhen(t.updated_at)}</td>
                    <td className="row-actions">
                      <Link className="btn btn-ghost btn-sm" to={`/tickets/${t.id}`}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={meta} onChange={(p) => update({ page: String(p) })} />
      </div>
    </div>
  );
}
