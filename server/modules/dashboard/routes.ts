import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool';
import { isStaffRole } from '../../lib/access';
import { requireAuth } from '../../middleware/auth';

export const dashboardRouter = Router();

interface CountRow {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
  unassigned: number;
  urgent: number;
  mine: number;
}

/**
 * One overview per role:
 *  - agents/admins see the whole queue plus workload across the team;
 *  - customers see only their own tickets (scoped counts, priority, category).
 */
dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const user = req.user!;
  const staff = isStaffRole(user.role);

  // Customers are always scoped to their own tickets; staff see everything.
  const scopeClause = staff ? '' : 't.requester_id = $1';
  const scopeParams = staff ? [] : [user.id];

  const countsResult = await query<CountRow>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE t.status = 'open')::int AS open,
            count(*) FILTER (WHERE t.status = 'in_progress')::int AS in_progress,
            count(*) FILTER (WHERE t.status = 'resolved')::int AS resolved,
            count(*) FILTER (WHERE t.status = 'closed')::int AS closed,
            count(*) FILTER (WHERE t.assignee_id IS NULL
                               AND t.status IN ('open','in_progress'))::int AS unassigned,
            count(*) FILTER (WHERE t.priority = 'urgent'
                               AND t.status IN ('open','in_progress'))::int AS urgent,
            count(*) FILTER (WHERE t.assignee_id = $${staff ? 1 : 2}
                               AND t.status IN ('open','in_progress'))::int AS mine
       FROM tickets t
       ${scopeClause ? `WHERE ${scopeClause}` : ''}`,
    staff ? [user.id] : [...scopeParams, user.id]
  );
  const row = countsResult.rows[0];

  const priorityResult = await query<{ priority: string; count: number }>(
    `SELECT t.priority, count(*)::int AS count FROM tickets t
      ${scopeClause ? `WHERE ${scopeClause}` : ''} GROUP BY t.priority`,
    scopeParams
  );
  const categoryResult = await query<{ category: string; count: number }>(
    `SELECT t.category, count(*)::int AS count FROM tickets t
      ${scopeClause ? `WHERE ${scopeClause}` : ''} GROUP BY t.category`,
    scopeParams
  );

  const recentResult = await query<Record<string, unknown>>(
    `SELECT t.id, t.ticket_no, t.subject, t.status, t.priority, t.category,
            t.created_at, t.updated_at,
            r.display_name AS requester_name,
            a.display_name AS assignee_name
       FROM tickets t
       JOIN users r ON r.id = t.requester_id
       LEFT JOIN users a ON a.id = t.assignee_id
      ${scopeClause ? `WHERE ${scopeClause}` : ''}
      ORDER BY t.updated_at DESC, t.ticket_no DESC
      LIMIT 8`,
    scopeParams
  );

  const counts: Record<string, number> = {
    total: row?.total ?? 0,
    open: row?.open ?? 0,
    in_progress: row?.in_progress ?? 0,
    resolved: row?.resolved ?? 0,
    closed: row?.closed ?? 0,
    unassigned: row?.unassigned ?? 0,
    urgent: row?.urgent ?? 0
  };
  // "mine" only means something for staff; customers have no queue.
  if (staff) counts.mine = row?.mine ?? 0;

  const priority: Record<string, number> = { low: 0, normal: 0, high: 0, urgent: 0 };
  for (const r of priorityResult.rows) priority[r.priority] = r.count;
  const category: Record<string, number> = { bug: 0, question: 0, feature: 0, billing: 0, access: 0, other: 0 };
  for (const r of categoryResult.rows) category[r.category] = r.count;

  let workload: { id: string; displayName: string; open: number; total: number }[] | undefined;
  if (staff) {
    const workloadResult = await query<{ id: string; display_name: string; open: number; total: number }>(
      `SELECT u.id, u.display_name,
              count(*) FILTER (WHERE t.status IN ('open','in_progress'))::int AS open,
              count(t.id)::int AS total
         FROM users u
         LEFT JOIN tickets t ON t.assignee_id = u.id
        WHERE u.role IN ('admin','agent') AND u.is_active = true
        GROUP BY u.id
        ORDER BY open DESC, u.display_name ASC`
    );
    workload = workloadResult.rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      open: r.open,
      total: r.total
    }));
  }

  res.json({
    data: {
      scope: staff ? 'all' : 'mine',
      counts,
      priority,
      category,
      recent: recentResult.rows,
      ...(workload ? { workload } : {})
    }
  });
});
