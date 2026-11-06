import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { DonutChart } from '../components/charts';
import { ErrorBanner, LoadingBlock, StatCard, priorityBadge, statusBadge } from '../components/ui';
import { CATEGORY_LABELS, type Dashboard, type TicketPriority, type TicketStatus } from '../types';

const STATUS_COLORS: Record<string, string> = {
  open: '#ef4444',
  in_progress: '#3b82f6',
  resolved: '#10b981',
  closed: '#94a3b8'
};

const PRIORITY_COLORS: Record<string, string> = {
  urgent: '#dc2626',
  high: '#f59e0b',
  normal: '#6366f1',
  low: '#94a3b8'
};

const CATEGORY_COLORS: Record<string, string> = {
  bug: '#ef4444',
  question: '#3b82f6',
  feature: '#8b5cf6',
  billing: '#f59e0b',
  access: '#10b981',
  other: '#94a3b8'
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

export default function DashboardPage() {
  const { user } = useAuth();
  const staff = user!.role === 'agent' || user!.role === 'admin';
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api
      .get<Dashboard>('/api/dashboard')
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error && !data) return <ErrorBanner message={error} />;
  if (!data) return <LoadingBlock label="Loading dashboard" />;

  const c = data.counts;
  const statusSlices = (['open', 'in_progress', 'resolved', 'closed'] as TicketStatus[]).map((s) => ({
    label: s.replace('_', ' '),
    value: c[s],
    color: STATUS_COLORS[s]
  }));
  const prioritySlices = (['urgent', 'high', 'normal', 'low'] as TicketPriority[]).map((p) => ({
    label: p,
    value: data.priority[p] ?? 0,
    color: PRIORITY_COLORS[p]
  }));
  const categorySlices = Object.entries(data.category)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => ({
      label: CATEGORY_LABELS[k as keyof typeof CATEGORY_LABELS] ?? k,
      value: v,
      color: CATEGORY_COLORS[k] ?? '#94a3b8'
    }));

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{staff ? 'Support dashboard' : 'My tickets'}</h1>
          <p className="muted">
            {staff
              ? 'Queue health, priority mix and workload across the support team.'
              : 'The status of every ticket you have opened with the support team.'}
          </p>
        </div>
        <div className="table-actions">
          <Link className="btn btn-primary" to="/tickets/new">
            + New ticket
          </Link>
          <Link className="btn btn-ghost" to="/tickets">
            All tickets
          </Link>
        </div>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="stats-grid">
        <StatCard label="Total tickets" value={c.total} hint={staff ? 'all customers' : 'opened by you'} />
        <StatCard label="Open" value={c.open} tone={c.open > 0 ? 'danger' : 'success'} />
        <StatCard label="In progress" value={c.in_progress} tone="info" />
        <StatCard label="Resolved" value={c.resolved} tone="success" />
        <StatCard label="Waiting for an agent" value={c.unassigned} tone={c.unassigned > 0 ? 'warning' : 'default'} />
        <StatCard label="Urgent & active" value={c.urgent} tone={c.urgent > 0 ? 'danger' : 'default'} />
        {staff && c.mine !== undefined && (
          <StatCard label="Assigned to me" value={c.mine} tone={c.mine > 0 ? 'warning' : 'default'} hint="active work" />
        )}
      </div>

      <div className="grid-3">
        <div className="card">
          <div className="card-header">
            <h2>By status</h2>
          </div>
          <DonutChart slices={statusSlices} centerLabel="tickets" />
        </div>
        <div className="card">
          <div className="card-header">
            <h2>By priority</h2>
          </div>
          <DonutChart slices={prioritySlices} centerLabel="tickets" />
        </div>
        <div className="card">
          <div className="card-header">
            <h2>By category</h2>
          </div>
          {categorySlices.length === 0 ? (
            <p className="muted">No tickets yet.</p>
          ) : (
            <DonutChart slices={categorySlices} centerLabel="tickets" />
          )}
        </div>
      </div>

      {staff && data.workload && (
        <div className="card">
          <div className="card-header">
            <h2>Agent workload</h2>
            <span className="muted">active tickets per person</span>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th className="num">Open work</th>
                  <th className="num">Assigned total</th>
                </tr>
              </thead>
              <tbody>
                {data.workload.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-title">{a.displayName}</td>
                    <td className="num">{a.open}</td>
                    <td className="num">{a.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2>Recent activity</h2>
          <Link className="btn btn-ghost btn-sm" to="/tickets">
            View all
          </Link>
        </div>
        {data.recent.length === 0 ? (
          <p className="muted">No tickets yet — open the first one.</p>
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
                {data.recent.map((t) => (
                  <tr key={t.id}>
                    <td className="cell-title">
                      <span className="mono muted">HD-{t.ticket_no}</span> <Link to={`/tickets/${t.id}`}>{t.subject}</Link>
                      <div className="cell-sub">{CATEGORY_LABELS[t.category]}</div>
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
      </div>
    </div>
  );
}
