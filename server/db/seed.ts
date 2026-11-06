import { pool, query } from './pool';
import { hashPassword } from '../lib/password';

const PASSWORD = (() => { const value = process.env.ADMIN_PASSWORD; if (!value || value.length < 16) throw new Error('ADMIN_PASSWORD must be at least 16 characters for seeding'); return value; })();

type PersonKey = 'admin' | 'agent' | 'agent2' | 'customer' | 'customer2';
type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
type TicketCategory = 'bug' | 'question' | 'feature' | 'billing' | 'access' | 'other';

async function ensureUser(email: string, displayName: string, role: string): Promise<string> {
  const existing = await query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (existing.rows.length > 0) return existing.rows[0].id;
  const hash = await hashPassword(PASSWORD);
  const inserted = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email.toLowerCase(), hash, displayName, role]
  );
  return inserted.rows[0].id;
}

interface SeedComment {
  author: 'requester' | 'agent' | 'agent2';

  body: string;
  internal?: boolean;
  hoursAgo: number;
}

interface SeedTicket {
  subject: string;
  body: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  requester: PersonKey;
  assignee?: PersonKey;
  createdHoursAgo: number;
  resolvedHoursAgo?: number;
  comments?: SeedComment[];
}

const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();

/** Idempotent: skips a ticket (and its dependent rows) when the subject exists. */
async function ensureTicket(t: SeedTicket, people: Record<PersonKey, string>): Promise<void> {
  const existing = await query('SELECT 1 FROM tickets WHERE subject = $1', [t.subject]);
  if (existing.rows.length > 0) return;

  const resolvedAt =
    t.status === 'resolved' || t.status === 'closed' ? iso(t.resolvedHoursAgo ?? t.createdHoursAgo - 2) : null;
  const updatedAgo =
    t.comments && t.comments.length > 0 ? Math.min(...t.comments.map((c) => c.hoursAgo)) : t.createdHoursAgo;

  const inserted = await query<{ id: string }>(
    `INSERT INTO tickets (requester_id, assignee_id, subject, body, category, priority, status, resolved_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      people[t.requester],
      t.assignee ? people[t.assignee] : null,
      t.subject,
      t.body,
      t.category,
      t.priority,
      t.status,
      resolvedAt,
      iso(t.createdHoursAgo),
      iso(updatedAgo)
    ]
  );
  const ticketId = inserted.rows[0].id;
  const actor = (who: 'requester' | 'agent' | 'agent2'): string =>
    who === 'requester' ? people[t.requester] : people[who];

  await query(
    `INSERT INTO ticket_events (ticket_id, actor_id, type, to_value, created_at)
     VALUES ($1, $2, 'created', $3, $4)`,
    [ticketId, people[t.requester], t.status, iso(t.createdHoursAgo)]
  );
  if (t.assignee) {
    await query(
      `INSERT INTO ticket_events (ticket_id, actor_id, type, to_value, created_at)
       VALUES ($1, $2, 'assigned', $3, $4)`,
      [ticketId, people.agent, t.assignee === 'agent' ? 'Alex Agent' : 'Morgan Agent', iso(t.createdHoursAgo - 1)]
    );
  }
  if (t.status !== 'open') {
    await query(
      `INSERT INTO ticket_events (ticket_id, actor_id, type, from_value, to_value, created_at)
       VALUES ($1, $2, 'status_changed', 'open', $3, $4)`,
      [ticketId, people.agent, t.status, iso(t.createdHoursAgo - 2)]
    );
  }

  for (const c of t.comments ?? []) {
    await query(
      `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [ticketId, actor(c.author), c.body, c.internal ?? false, iso(c.hoursAgo)]
    );
    await query(
      `INSERT INTO ticket_events (ticket_id, actor_id, type, created_at)
       VALUES ($1, $2, $3, $4)`,
      [ticketId, actor(c.author), c.internal ? 'note_added' : 'commented', iso(c.hoursAgo)]
    );
  }
}

async function main(): Promise<void> {
  const ids = {
    admin: await ensureUser('admin@help.local', 'Avery Admin', 'admin'),
    agent: await ensureUser('agent@help.local', 'Alex Agent', 'agent'),
    agent2: await ensureUser('agent2@help.local', 'Morgan Agent', 'agent'),
    customer: await ensureUser('customer@help.local', 'Casey Customer', 'customer'),
    customer2: await ensureUser('customer2@help.local', 'Jordan Customer', 'customer')
  };

  const tickets: SeedTicket[] = [
    {
      subject: 'Cannot sign in after password reset',
      body: 'I reset my password this morning and now the login page rejects the new password every time. I have tried typing it slowly and copying it from a password manager — same result.',
      category: 'bug',
      priority: 'urgent',
      status: 'open',
      requester: 'customer',
      createdHoursAgo: 3,
      comments: [
        { author: 'requester', body: 'Adding a screenshot of the error banner in case it helps.', hoursAgo: 2.5 }
      ]
    },
    {
      subject: 'CSV export produces an empty file',
      body: 'When I export the March report to CSV the download completes but the file has only headers and no rows. XLSX export works fine.',
      category: 'bug',
      priority: 'high',
      status: 'in_progress',
      requester: 'customer',
      assignee: 'agent',
      createdHoursAgo: 30,
      comments: [
        {
          author: 'agent',
          body: 'Thanks for reporting this. Which date range are you selecting when you export?',
          hoursAgo: 26
        },
        { author: 'requester', body: '1 March to 31 March, same range that worked last month.', hoursAgo: 24 },
        {
          author: 'agent',
          body: 'Reproduced on staging with that range — the row filter is applied after the writer stops. Fix is in review.',
          internal: true,
          hoursAgo: 20
        }
      ]
    },
    {
      subject: 'How do I add a second administrator?',
      body: 'We want a backup admin for our workspace. Is this self-service or do we need to contact support?',
      category: 'question',
      priority: 'low',
      status: 'resolved',
      requester: 'customer2',
      assignee: 'agent',
      createdHoursAgo: 70,
      resolvedHoursAgo: 60,
      comments: [
        {
          author: 'agent',
          body: 'Open Settings → Members, invite the person, then change their role to Admin. They will have full access immediately.',
          hoursAgo: 62
        },
        { author: 'requester', body: 'That worked, thank you!', hoursAgo: 61 }
      ]
    },
    {
      subject: 'Invoice 2026-09 charged twice',
      body: 'Our card shows two identical charges for the September invoice. Please refund one of them.',
      category: 'billing',
      priority: 'urgent',
      status: 'closed',
      requester: 'customer',
      assignee: 'agent2',
      createdHoursAgo: 200,
      resolvedHoursAgo: 170,
      comments: [
        {
          author: 'agent2',
          body: 'Confirmed the duplicate capture and issued the refund — it should appear on the statement within 3 business days.',
          hoursAgo: 172
        },
        { author: 'requester', body: 'Refund received. Closing this off, thanks.', hoursAgo: 168 }
      ]
    },
    {
      subject: 'Dark mode / theme request',
      body: 'The dashboard is very bright at night. Could you add a dark theme, or at least follow the OS preference?',
      category: 'feature',
      priority: 'low',
      status: 'open',
      requester: 'customer2',
      createdHoursAgo: 8
    },
    {
      subject: 'API returns 500 on /reports/weekly',
      body: 'Our integration started receiving 500 responses from /reports/weekly on Tuesday. Other endpoints are fine. Request id: 9f2c-77aa.',
      category: 'bug',
      priority: 'high',
      status: 'in_progress',
      requester: 'customer',
      assignee: 'agent2',
      createdHoursAgo: 50,
      comments: [
        { author: 'agent2', body: 'Thanks — we are correlating that request id with our logs now.', hoursAgo: 46 },
        {
          author: 'agent2',
          body: 'Root cause looks like the null timezone on legacy report rows. Draft fix running through tests.',
          internal: true,
          hoursAgo: 44
        }
      ]
    },
    {
      subject: 'Please unlock my account',
      body: 'I changed phones and lost my 2FA device. I am locked out of the admin console.',
      category: 'access',
      priority: 'normal',
      status: 'resolved',
      requester: 'customer2',
      assignee: 'agent',
      createdHoursAgo: 96,
      resolvedHoursAgo: 90,
      comments: [
        {
          author: 'agent',
          body: 'Identity verified with the backup code — 2FA has been reset. Please enrol a new device when you sign in.',
          hoursAgo: 90
        }
      ]
    },
    {
      subject: 'Question about storage limits',
      body: 'Does the file attachment quota reset monthly, or is it a hard cap for the whole workspace?',
      category: 'question',
      priority: 'low',
      status: 'open',
      requester: 'customer',
      createdHoursAgo: 1,
      comments: [{ author: 'requester', body: 'No rush — next business day is fine.', hoursAgo: 0.5 }]
    }
  ];

  for (const ticket of tickets) await ensureTicket(ticket, ids);

  console.log('Seeded demo users:');
  console.log('  admin@help.local    role=admin');
  console.log('  agent@help.local    role=agent');
  console.log('  agent2@help.local   role=agent');
  console.log('  customer@help.local role=customer');
  console.log('  customer2@help.local role=customer');
  console.log('Seeded 8 tickets (3 open, 2 in_progress, 2 resolved, 1 closed) with comments and events.');
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (error) => {
    console.error(error);
    await pool.end();
    process.exit(1);
  });
