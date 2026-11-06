import { describe, expect, it } from 'vitest';
import { addComment, createSession, createTicket, nextId, req } from './helpers';

describe('ticket creation', () => {
  it('creates a ticket with defaults, a human ticket number and a created event', async () => {
    const { cookie, user } = await createSession('customer', 'tc-create');
    const res = await req(cookie).post('/api/tickets').send({
      subject: 'Printer is jammed again',
      body: 'The third-floor printer refuses to pick up paper.'
    });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.priority).toBe('normal');
    expect(res.body.data.category).toBe('other');
    expect(res.body.data.ticket_no).toBeGreaterThanOrEqual(1001);
    expect(res.body.data.requester_id).toBe(user.id);
    expect(res.body.data.assignee_id).toBeNull();

    const events = await req(cookie).get(`/api/tickets/${res.body.data.id}/events`);
    expect(events.body.data.map((e: { type: string }) => e.type)).toContain('created');
  });

  it('lets agents log tickets too', async () => {
    const { cookie } = await createSession('agent', 'tc-agent');
    const ticket = await createTicket(cookie, { category: 'bug', priority: 'high' });
    expect(ticket.id).toBeTruthy();
  });

  it('validates the create payload', async () => {
    const { cookie } = await createSession('customer', 'tc-validate');
    const cases: Array<[Record<string, unknown>]> = [
      [{ subject: 'ab', body: 'Valid description here.' }],
      [{ subject: 'Valid subject', body: 'x' }],
      [{ subject: 'Valid subject', body: 'Valid description here.', priority: 'asap' }],
      [{ subject: 'Valid subject', body: 'Valid description here.', category: 'nope' }],
      [{ subject: 'x'.repeat(161), body: 'Valid description here.' }]
    ];
    for (const [payload] of cases) {
      const res = await req(cookie).post('/api/tickets').send(payload);
      expect(res.status, JSON.stringify(payload).slice(0, 60)).toBe(400);
    }
    expect((await req(cookie).get('/api/tickets')).status).toBe(200);
  });

  it('requires authentication to open a ticket', async () => {
    const res = await req().post('/api/tickets').send({ subject: 'Anon report', body: 'No session here.' });
    expect(res.status).toBe(401);
  });
});

describe('ticket listing', () => {
  it('paginates with meta and returns newest activity first', async () => {
    const { cookie } = await createSession('customer', 'tc-list');
    const t1 = await createTicket(cookie, { subject: `First ${nextId()}` });
    const t2 = await createTicket(cookie, { subject: `Second ${nextId()}` });

    const page1 = await req(cookie).get('/api/tickets?page=1&pageSize=2');
    expect(page1.status).toBe(200);
    expect(page1.body.meta.total).toBe(2);
    expect(page1.body.meta.totalPages).toBe(1);
    expect(page1.body.data).toHaveLength(2);
    // later ticket first (tie-breaks on ticket_no)
    expect(page1.body.data[0].id).toBe(t2.id);

    // a comment moves a ticket back to the top
    await addComment(cookie, t1.id, 'Any update on this?');
    const page2 = await req(cookie).get('/api/tickets');
    expect(page2.body.data[0].id).toBe(t1.id);
  });

  it('filters by status, priority, category and free text', async () => {
    const customer = await createSession('customer', 'tc-filter-c');
    const agent = await createSession('agent', 'tc-filter-a');
    const t1 = await createTicket(customer.cookie, {
      subject: `Refund request ${nextId()}`,
      category: 'billing',
      priority: 'urgent'
    });
    const t2 = await createTicket(customer.cookie, {
      subject: `Login loop ${nextId()}`,
      category: 'bug',
      priority: 'low'
    });
    // agent resolves t2 so status differs
    const resolved = await req(agent.cookie).patch(`/api/tickets/${t2.id}`).send({ status: 'resolved' });
    expect(resolved.status).toBe(200);

    const open = await req(customer.cookie).get('/api/tickets?status=open');
    expect(open.body.data.map((r: { id: string }) => r.id)).toEqual([t1.id]);

    const done = await req(customer.cookie).get('/api/tickets?status=resolved');
    expect(done.body.data.map((r: { id: string }) => r.id)).toEqual([t2.id]);

    const urgent = await req(customer.cookie).get('/api/tickets?priority=urgent');
    expect(urgent.body.data.map((r: { id: string }) => r.id)).toEqual([t1.id]);

    const bugs = await req(customer.cookie).get('/api/tickets?category=bug');
    expect(bugs.body.data.map((r: { id: string }) => r.id)).toEqual([t2.id]);

    const search = await req(customer.cookie).get(`/api/tickets?q=${encodeURIComponent(t1.subject.split(' ')[1])}`);
    expect(search.body.data.map((r: { id: string }) => r.id)).toContain(t1.id);

    const none = await req(customer.cookie).get('/api/tickets?q=zzz-no-such-ticket');
    expect(none.body.data).toHaveLength(0);
    expect(none.body.meta.total).toBe(0);
  });

  it('scopes staff views: mine and unassigned', async () => {
    const customer = await createSession('customer', 'tc-scope-c');
    const agentA = await createSession('agent', 'tc-scope-a');
    const agentB = await createSession('agent', 'tc-scope-b');
    const mine = await createTicket(customer.cookie, { subject: `Mine ${nextId()}` });
    const theirs = await createTicket(customer.cookie, { subject: `Theirs ${nextId()}` });

    expect((await req(agentA.cookie).post(`/api/tickets/${mine.id}/claim`)).status).toBe(200);

    const scopedMine = await req(agentA.cookie).get('/api/tickets?scope=mine');
    expect(scopedMine.body.data.map((r: { id: string }) => r.id)).toEqual([mine.id]);

    const scopedTheirs = await req(agentB.cookie).get('/api/tickets?scope=mine');
    expect(scopedTheirs.body.data.map((r: { id: string }) => r.id)).not.toContain(mine.id);

    const unassigned = await req(agentB.cookie).get('/api/tickets?scope=unassigned');
    const unassignedIds = unassigned.body.data.map((r: { id: string }) => r.id);
    expect(unassignedIds).toContain(theirs.id);
    expect(unassignedIds).not.toContain(mine.id);
  });

  it('only ever shows a customer their own tickets', async () => {
    const alice = await createSession('customer', 'tc-iso-a');
    const bob = await createSession('customer', 'tc-iso-b');
    const secret = await createTicket(alice.cookie, { subject: `Alice secret ${nextId()}` });

    const bobList = await req(bob.cookie).get('/api/tickets?pageSize=100');
    expect(bobList.body.data.map((r: { id: string }) => r.id)).not.toContain(secret.id);
    expect(JSON.stringify(bobList.body)).not.toContain('Alice secret');
  });
});

describe('ticket detail', () => {
  it('returns full detail to requester and staff, with staff-only fields split', async () => {
    const customer = await createSession('customer', 'tc-det-c');
    const agent = await createSession('agent', 'tc-det-a');
    const ticket = await createTicket(customer.cookie, { subject: `Detail check ${nextId()}` });
    await req(agent.cookie).post(`/api/tickets/${ticket.id}/claim`);

    const asStaff = await req(agent.cookie).get(`/api/tickets/${ticket.id}`);
    expect(asStaff.status).toBe(200);
    expect(asStaff.body.data.body).toContain('Synthetic test ticket');
    expect(asStaff.body.data.requester_email).toBe(customer.user.email);
    expect(asStaff.body.data.note_count).toBe(0);
    expect(asStaff.body.data).toHaveProperty('assignee_email');

    const asCustomer = await req(customer.cookie).get(`/api/tickets/${ticket.id}`);
    expect(asCustomer.status).toBe(200);
    expect(asCustomer.body.data).not.toHaveProperty('note_count');
    expect(asCustomer.body.data).not.toHaveProperty('assignee_email');
    expect(asCustomer.body.data.assignee_name).toBe(agent.user.displayName);
  });

  it('returns 404 for an unknown but well-formed id and 400 for garbage', async () => {
    const { cookie } = await createSession('customer', 'tc-det-404');
    expect((await req(cookie).get('/api/tickets/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await req(cookie).get('/api/tickets/not-a-uuid')).status).toBe(400);
  });
});

describe('triage by support staff', () => {
  it('lets an agent change priority and category with audit events', async () => {
    const customer = await createSession('customer', 'tc-triage-c');
    const agent = await createSession('agent', 'tc-triage-a');
    const ticket = await createTicket(customer.cookie, { subject: `Triage ${nextId()}` });

    const prio = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ priority: 'urgent' });
    expect(prio.status).toBe(200);
    expect(prio.body.data.priority).toBe('urgent');

    const cat = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ category: 'access' });
    expect(cat.status).toBe(200);
    expect(cat.body.data.category).toBe('access');

    const events = await req(agent.cookie).get(`/api/tickets/${ticket.id}/events`);
    const prioEvents = events.body.data.filter((e: { type: string }) => e.type === 'priority_changed');
    expect(prioEvents).toHaveLength(1);
    expect(prioEvents[0].from_value).toBe('normal');
    expect(prioEvents[0].to_value).toBe('urgent');

    // repeating the same value is a no-op, not a second event
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ priority: 'urgent' })).status).toBe(200);
    const again = await req(agent.cookie).get(`/api/tickets/${ticket.id}/events`);
    expect(again.body.data.filter((e: { type: string }) => e.type === 'priority_changed')).toHaveLength(1);
  });

  it('assigns and unassigns agents, refusing customers as assignees', async () => {
    const customer = await createSession('customer', 'tc-asg-c');
    const agent = await createSession('agent', 'tc-asg-a');
    const other = await createSession('agent', 'tc-asg-b');
    const ticket = await createTicket(customer.cookie, { subject: `Assign ${nextId()}` });

    const bad = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ assigneeId: customer.user.id });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/support agent/i);

    const ok = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ assigneeId: other.user.id });
    expect(ok.status).toBe(200);
    expect(ok.body.data.assignee_name).toBe(other.user.displayName);

    const off = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ assigneeId: null });
    expect(off.status).toBe(200);
    expect(off.body.data.assignee_id).toBeNull();

    const events = await req(agent.cookie).get(`/api/tickets/${ticket.id}/events`);
    const assigned = events.body.data.filter((e: { type: string }) => e.type === 'assigned');
    expect(assigned).toHaveLength(2);
    expect(assigned[1].to_value).toBeNull();
  });

  it('walks the lifecycle open → in_progress → resolved → closed and reopens', async () => {
    const customer = await createSession('customer', 'tc-life-c');
    const agent = await createSession('agent', 'tc-life-a');
    const ticket = await createTicket(customer.cookie, { subject: `Lifecycle ${nextId()}` });

    const step = async (to: string, expectStatus = 200) => {
      const res = await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: to });
      expect(res.status, `${to} -> ${res.status}`).toBe(expectStatus);
      return res;
    };

    await step('in_progress');
    const resolved = await step('resolved');
    expect(resolved.body.data.resolved_at).toBeTruthy();
    await step('closed');
    expect((await req(agent.cookie).get(`/api/tickets/${ticket.id}`)).body.data.status).toBe('closed');

    // reopening clears the old resolution timestamp
    const reopened = await step('open');
    expect(reopened.body.data.resolved_at).toBeNull();

    const events = await req(agent.cookie).get(`/api/tickets/${ticket.id}/events`);
    const moves = events.body.data.filter((e: { type: string }) => e.type === 'status_changed');
    expect(moves.map((e: { to_value: string }) => e.to_value)).toEqual([
      'in_progress',
      'resolved',
      'closed',
      'open'
    ]);
    expect(moves[0].from_value).toBe('open');
  });

  it('rejects illegal transitions and repeat moves with 409', async () => {
    const customer = await createSession('customer', 'tc-bad-c');
    const agent = await createSession('agent', 'tc-bad-a');
    const ticket = await createTicket(customer.cookie, { subject: `Bad moves ${nextId()}` });

    // open cannot jump straight to closed
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'closed' })).status).toBe(409);
    // ...so it is still open
    expect((await req(agent.cookie).get(`/api/tickets/${ticket.id}`)).body.data.status).toBe('open');
    // moving to the current status is a conflict too
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'open' })).status).toBe(409);

    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' });
    // resolved cannot jump backwards to closed from open work; and resolved -> resolved is a repeat
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' })).status).toBe(409);
    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'closed' });
    // closed tickets can only reopen
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' })).status).toBe(409);
    expect((await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'in_progress' })).status).toBe(409);
  });
});

describe('customer edits', () => {
  it('allows editing subject and description while the ticket is open work', async () => {
    const { cookie } = await createSession('customer', 'tc-edit-c');
    const ticket = await createTicket(cookie, { subject: `Before edit ${nextId()}` });
    const res = await req(cookie).patch(`/api/tickets/${ticket.id}`).send({
      subject: 'After edit - clearer now',
      body: 'Rewritten with reproduction steps.'
    });
    expect(res.status).toBe(200);
    expect(res.body.data.subject).toBe('After edit - clearer now');
    expect(res.body.data.body).toContain('reproduction steps');
  });

  it('blocks triage fields and edits on resolved tickets', async () => {
    const customer = await createSession('customer', 'tc-edit2-c');
    const agent = await createSession('agent', 'tc-edit2-a');
    const ticket = await createTicket(customer.cookie, { subject: `Locked ${nextId()}` });

    for (const payload of [
      { status: 'in_progress' },
      { priority: 'urgent' },
      { category: 'bug' },
      { assigneeId: agent.user.id }
    ]) {
      const res = await req(customer.cookie).patch(`/api/tickets/${ticket.id}`).send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(403);
    }

    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' });
    const edit = await req(customer.cookie).patch(`/api/tickets/${ticket.id}`).send({ subject: 'Too late to edit' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.message).toMatch(/no longer be edited/i);
  });
});

describe('claiming', () => {
  it('claims an open ticket, is idempotent, and refuses claimed or resolved ones', async () => {
    const customer = await createSession('customer', 'tc-claim-c');
    const agentA = await createSession('agent', 'tc-claim-a');
    const agentB = await createSession('agent', 'tc-claim-b');
    const ticket = await createTicket(customer.cookie, { subject: `Claim me ${nextId()}` });

    const first = await req(agentA.cookie).post(`/api/tickets/${ticket.id}/claim`);
    expect(first.status).toBe(200);
    expect(first.body.data.assignee_id).toBe(agentA.user.id);

    // same agent again: idempotent success
    expect((await req(agentA.cookie).post(`/api/tickets/${ticket.id}/claim`)).status).toBe(200);
    // different agent: conflict
    const second = await req(agentB.cookie).post(`/api/tickets/${ticket.id}/claim`);
    expect(second.status).toBe(409);
    expect(second.body.error.message).toMatch(/already assigned/i);

    // resolved tickets leave the queue
    await req(agentA.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' });
    expect((await req(agentB.cookie).post(`/api/tickets/${ticket.id}/claim`)).status).toBe(409);
  });

  it('blocks customers from claiming and anonymous callers entirely', async () => {
    const customer = await createSession('customer', 'tc-claim-x');
    const ticket = await createTicket(customer.cookie, { subject: `No claim ${nextId()}` });
    expect((await req(customer.cookie).post(`/api/tickets/${ticket.id}/claim`)).status).toBe(403);
    expect((await req().post(`/api/tickets/${ticket.id}/claim`)).status).toBe(401);
  });

  it('lets exactly one of six concurrent agents win the claim', async () => {
    const customer = await createSession('customer', 'tc-race-c');
    const ticket = await createTicket(customer.cookie, { subject: `Race ${nextId()}` });
    const agents = await Promise.all(
      Array.from({ length: 6 }, (_, i) => createSession('agent', `tc-race-${i}`))
    );

    const results = await Promise.all(
      agents.map((a) => req(a.cookie).post(`/api/tickets/${ticket.id}/claim`))
    );
    const winners = results.filter((r) => r.status === 200);
    const losers = results.filter((r) => r.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(5);

    const detail = await req(customer.cookie).get(`/api/tickets/${ticket.id}`);
    expect(detail.body.data.assignee_id).toBe(winners[0].body.data.assignee_id);

    // exactly one assignment event: losers must not pollute the audit trail
    const trail = await req(agents[0].cookie).get(`/api/tickets/${ticket.id}/events`);
    const assigned = trail.body.data.filter((e: { type: string }) => e.type === 'assigned');
    expect(assigned).toHaveLength(1);
  });
});

describe('comments and internal notes', () => {
  it('appends public replies from both sides and keeps chronological order', async () => {
    const customer = await createSession('customer', 'tc-com-c');
    const agent = await createSession('agent', 'tc-com-a');
    const ticket = await createTicket(customer.cookie, { subject: `Conversation ${nextId()}` });

    expect((await addComment(customer.cookie, ticket.id, 'First line from the customer.')).status).toBe(201);
    expect((await addComment(agent.cookie, ticket.id, 'Support replies here.')).status).toBe(201);
    expect((await addComment(customer.cookie, ticket.id, 'Thanks, that helped.')).status).toBe(201);

    const list = await req(customer.cookie).get(`/api/tickets/${ticket.id}/comments`);
    expect(list.body.data).toHaveLength(3);
    expect(list.body.data[0].body).toContain('First line');
    expect(list.body.data[1].author_name).toBe(agent.user.displayName);
    expect(list.body.data.every((c: { is_internal: boolean }) => !c.is_internal)).toBe(true);
  });

  it('lets agents keep internal notes customers can never read', async () => {
    const customer = await createSession('customer', 'tc-note-c');
    const agent = await createSession('agent', 'tc-note-a');
    const ticket = await createTicket(customer.cookie, { subject: `Notes ${nextId()}` });

    expect((await addComment(customer.cookie, ticket.id, 'Public hello')).status).toBe(201);
    // customers may not flag their own comments internal
    expect((await addComment(customer.cookie, ticket.id, 'Sneaky', true)).status).toBe(403);
    expect((await addComment(agent.cookie, ticket.id, 'Internal diagnosis', true)).status).toBe(201);

    const customerView = await req(customer.cookie).get(`/api/tickets/${ticket.id}/comments`);
    expect(customerView.body.data).toHaveLength(1);
    expect(JSON.stringify(customerView.body)).not.toContain('Internal diagnosis');

    const staffView = await req(agent.cookie).get(`/api/tickets/${ticket.id}/comments`);
    expect(staffView.body.data).toHaveLength(2);
    expect(staffView.body.data[1].is_internal).toBe(true);

    // and the activity trail hides internal-note events from the customer
    const customerEvents = await req(customer.cookie).get(`/api/tickets/${ticket.id}/events`);
    expect(customerEvents.body.data.map((e: { type: string }) => e.type)).not.toContain('note_added');
    const staffEvents = await req(agent.cookie).get(`/api/tickets/${ticket.id}/events`);
    expect(staffEvents.body.data.map((e: { type: string }) => e.type)).toContain('note_added');
  });

  it('refuses conversation on closed tickets until they reopen', async () => {
    const customer = await createSession('customer', 'tc-closed-c');
    const agent = await createSession('agent', 'tc-closed-a');
    const ticket = await createTicket(customer.cookie, { subject: `Closed door ${nextId()}` });

    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' });
    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'closed' });

    const blocked = await addComment(customer.cookie, ticket.id, 'One more thing...');
    expect(blocked.status).toBe(409);
    const staffBlocked = await addComment(agent.cookie, ticket.id, 'Post-mortem note');
    expect(staffBlocked.status).toBe(409);

    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'open' });
    expect((await addComment(customer.cookie, ticket.id, 'Back after reopen')).status).toBe(201);
  });

  it('rejects empty comments', async () => {
    const { cookie } = await createSession('customer', 'tc-empty');
    const ticket = await createTicket(cookie, { subject: `Empty comment ${nextId()}` });
    const res = await req(cookie).post(`/api/tickets/${ticket.id}/comments`).send({ body: '' });
    expect(res.status).toBe(400);
  });
});
