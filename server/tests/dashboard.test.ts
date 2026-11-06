import { describe, expect, it } from 'vitest';
import { createSession, createTicket, nextId, req } from './helpers';

describe('dashboard', () => {
  it('requires authentication', async () => {
    expect((await req().get('/api/dashboard')).status).toBe(401);
  });

  it('scopes a customer to their own tickets only', async () => {
    const alice = await createSession('customer', 'dash-alice');
    const bob = await createSession('customer', 'dash-bob');
    const t1 = await createTicket(alice.cookie, { subject: `Alice one ${nextId()}`, priority: 'urgent' });
    await createTicket(alice.cookie, { subject: `Alice two ${nextId()}`, priority: 'low' });
    await createTicket(bob.cookie, { subject: `Bob only ${nextId()}` });
    void t1;

    const res = await req(alice.cookie).get('/api/dashboard');
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.scope).toBe('mine');
    expect(data.counts.total).toBe(2);
    expect(data.counts.open).toBe(2);
    expect(data.priority.urgent).toBe(1);
    expect(data.priority.low).toBe(1);
    expect(data.recent).toHaveLength(2);
    // customers have no queue, so staff-only fields are absent
    expect(data.counts.mine).toBeUndefined();
    expect(data.workload).toBeUndefined();
    // bob's ticket never appears
    const json = JSON.stringify(data);
    expect(json).not.toContain('Bob only');
    expect(json).not.toContain(bob.user.id);
  });

  it('gives an agent the whole queue, workload and scoped filters', async () => {
    const customer = await createSession('customer', 'dash-cust');
    const agent = await createSession('agent', 'dash-agent');
    const ticket = await createTicket(customer.cookie, { subject: `Queue item ${nextId()}` });

    const res = await req(agent.cookie).get('/api/dashboard');
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.scope).toBe('all');
    expect(data.counts.total).toBeGreaterThanOrEqual(1);
    expect(data.counts.open).toBeGreaterThanOrEqual(1);
    expect(data.counts.unassigned).toBeGreaterThanOrEqual(1);
    expect(typeof data.counts.mine).toBe('number');
    expect(Array.isArray(data.workload)).toBe(true);
    expect(data.workload.some((w: { displayName: string }) => w.displayName === agent.user.displayName)).toBe(true);
    expect(data.recent.some((r: { id: string }) => r.id === ticket.id)).toBe(true);
    expect(data.category.question).toBeGreaterThanOrEqual(1);
  });

  it('moves the counts as work progresses', async () => {
    const customer = await createSession('customer', 'dash-move-c');
    const agent = await createSession('agent', 'dash-move-a');

    const before = (await req(agent.cookie).get('/api/dashboard')).body.data.counts;
    const ticket = await createTicket(customer.cookie, { subject: `Moving ${nextId()}` });

    const afterCreate = (await req(agent.cookie).get('/api/dashboard')).body.data.counts;
    expect(afterCreate.total).toBe(before.total + 1);
    expect(afterCreate.unassigned).toBe(before.unassigned + 1);
    expect(afterCreate.open).toBe(before.open + 1);

    await req(agent.cookie).post(`/api/tickets/${ticket.id}/claim`);
    const afterClaim = (await req(agent.cookie).get('/api/dashboard')).body.data.counts;
    expect(afterClaim.unassigned).toBe(afterCreate.unassigned - 1);
    expect(afterClaim.mine).toBe((before.mine ?? 0) + 1);

    await req(agent.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'resolved' });
    const afterResolve = (await req(agent.cookie).get('/api/dashboard')).body.data.counts;
    expect(afterResolve.open).toBe(afterClaim.open - 1);
    expect(afterResolve.resolved).toBe(before.resolved + 1);
  });

  it('never leaks another customer ticket into a stranger dashboard', async () => {
    const owner = await createSession('customer', 'dash-own');
    const stranger = await createSession('customer', 'dash-str');
    const ticket = await createTicket(owner.cookie, { subject: `Hidden ${nextId()}` });
    await req(owner.cookie)
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'Secret context 424242' });

    const res = await req(stranger.cookie).get('/api/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.data.counts.total).toBe(0);
    expect(res.body.data.recent).toHaveLength(0);
    const json = JSON.stringify(res.body.data);
    expect(json).not.toContain('Hidden');
    expect(json).not.toContain('424242');
  });
});

describe('health check', () => {
  it('responds without authentication', async () => {
    const res = await req().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('helpdesk-ticketing');
  });
});
