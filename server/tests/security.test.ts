import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, addComment, createSession, createTicket, nextId, req } from './helpers';

describe('security headers and CSRF', () => {
  it('applies strict security headers on API responses', async () => {
    const res = await req().get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options'] ?? res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['referrer-policy']).toBeTruthy();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects mutations that lack the X-Requested-With header', async () => {
    const { cookie } = await createSession('customer', 'csrf-cust');
    const res = await req(cookie)
      .post('/api/tickets')
      .set('X-Requested-With', '')
      .send({ subject: 'No header here', body: 'A description of the issue.' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/X-Requested-With/i);
  });

  it('rejects mutations from a foreign Origin', async () => {
    const { cookie } = await createSession('customer', 'csrf-origin');
    const res = await req(cookie)
      .post('/api/tickets')
      .set('Origin', 'https://evil.example.com')
      .send({ subject: 'Foreign origin', body: 'A description of the issue.' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/Cross-origin/i);
  });

  it('still allows same-origin mutations', async () => {
    const { cookie } = await createSession('customer', 'csrf-ok');
    // Listen on an ephemeral port so the Origin we send can exactly match the
    // Host the guard will see (a fixed localhost origin would not match).
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await request(server)
        .post('/api/tickets')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Origin', `http://127.0.0.1:${port}`)
        .send({ subject: `Same origin ${nextId()}`, body: 'Sent from the real origin.' });
      expect(res.status).toBe(201);
    } finally {
      server.close();
    }
  });
});

describe('authentication boundary', () => {
  it('returns 401 for every protected route without a session', async () => {
    const checks: Array<['get' | 'post' | 'patch', string]> = [
      ['get', '/api/tickets'],
      ['get', '/api/dashboard'],
      ['get', '/api/auth/me'],
      ['get', '/api/auth/users'],
      ['get', '/api/auth/agents'],
      ['post', '/api/tickets'],
      ['get', '/api/tickets/00000000-0000-4000-8000-000000000000'],
      ['get', '/api/tickets/00000000-0000-4000-8000-000000000000/comments'],
      ['patch', '/api/tickets/00000000-0000-4000-8000-000000000000']
    ];
    for (const [method, path] of checks) {
      const res = await req()[method](path);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it('rejects an invalid session cookie', async () => {
    const res = await req('help07_sid=not-a-real-token').get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});

describe('role-based access control (RBAC)', () => {
  it('lets every authenticated role read the dashboard and ticket list', async () => {
    for (const role of ['customer', 'agent', 'admin'] as const) {
      const { cookie } = await createSession(role, `rbac-${role}`);
      expect((await req(cookie).get('/api/dashboard')).status, role).toBe(200);
      expect((await req(cookie).get('/api/tickets')).status, role).toBe(200);
    }
  });

  it('restricts triage actions (claim, status) to agents and admins', async () => {
    const customer = await createSession('customer', 'rbac-cust');
    const ticket = await createTicket(customer.cookie, { subject: `RBAC ${nextId()}` });
    expect((await req(customer.cookie).post(`/api/tickets/${ticket.id}/claim`)).status).toBe(403);
    expect(
      (await req(customer.cookie).patch(`/api/tickets/${ticket.id}`).send({ status: 'in_progress' })).status
    ).toBe(403);
    expect((await req(customer.cookie).patch(`/api/tickets/${ticket.id}`).send({ priority: 'urgent' })).status).toBe(
      403
    );
  });

  it('restricts the staff directory to agents and admins', async () => {
    for (const role of ['customer'] as const) {
      const { cookie } = await createSession(role, `rbac-dir-${role}`);
      expect((await req(cookie).get('/api/auth/agents')).status, role).toBe(403);
    }
  });

  it('restricts user administration to admins', async () => {
    for (const role of ['agent', 'customer'] as const) {
      const { cookie } = await createSession(role, `rbac-usr-${role}`);
      expect((await req(cookie).get('/api/auth/users')).status, role).toBe(403);
    }
  });
});

describe('cross-tenant isolation (IDOR)', () => {
  it('keeps one customer ticket invisible to another customer', async () => {
    const owner = await createSession('customer', 'idor-owner');
    const intruder = await createSession('customer', 'idor-intruder');
    const strangerAgent = await createSession('agent', 'idor-agent');

    const ticket = await createTicket(owner.cookie, {
      subject: `Confidential ${nextId()}`,
      body: 'Salary figures leaked in the attachment.'
    });
    await addComment(owner.cookie, ticket.id, 'My employee number is 555-0102.');

    // the intruding customer: everything is a 404 (existence is not leaked)
    expect((await req(intruder.cookie).get(`/api/tickets/${ticket.id}`)).status).toBe(404);
    expect((await req(intruder.cookie).get(`/api/tickets/${ticket.id}/comments`)).status).toBe(404);
    expect((await req(intruder.cookie).get(`/api/tickets/${ticket.id}/events`)).status).toBe(404);
    expect(
      (await req(intruder.cookie).patch(`/api/tickets/${ticket.id}`).send({ subject: 'Hijacked' })).status
    ).toBe(404);
    expect((await req(intruder.cookie).post(`/api/tickets/${ticket.id}/comments`).send({ body: 'hi' })).status).toBe(
      404
    );
    // claiming is role-gated before ownership, so a customer always gets the
    // same 403 for every id (own, foreign or unknown) - no existence signal
    expect((await req(intruder.cookie).post(`/api/tickets/${ticket.id}/claim`)).status).toBe(403);

    // and no trace appears in lists or dashboards the intruder can read
    expect(JSON.stringify((await req(intruder.cookie).get('/api/tickets?pageSize=100')).body)).not.toContain(
      'Confidential'
    );
    expect(JSON.stringify((await req(intruder.cookie).get('/api/dashboard')).body)).not.toContain('Confidential');
    expect(JSON.stringify((await req(intruder.cookie).get('/api/dashboard')).body)).not.toContain('555-0102');

    // agents are legitimate staff and can see it; the owner still has access
    expect((await req(strangerAgent.cookie).get(`/api/tickets/${ticket.id}`)).status).toBe(200);
    expect((await req(owner.cookie).get(`/api/tickets/${ticket.id}`)).status).toBe(200);
  });

  it('never leaks internal notes through any customer-visible surface', async () => {
    const customer = await createSession('customer', 'idor-note-c');
    const agent = await createSession('agent', 'idor-note-a');
    const otherCustomer = await createSession('customer', 'idor-note-x');

    const ticket = await createTicket(customer.cookie, { subject: `Note leak ${nextId()}` });
    await addComment(agent.cookie, ticket.id, 'INTERNAL: customer caused this by X', true);

    const surfaces = [
      `/api/tickets/${ticket.id}`,
      `/api/tickets/${ticket.id}/comments`,
      `/api/tickets/${ticket.id}/events`,
      '/api/tickets?pageSize=100',
      '/api/dashboard'
    ];
    for (const path of surfaces) {
      const res = await req(customer.cookie).get(path);
      expect(res.status, path).toBe(200);
      expect(JSON.stringify(res.body), path).not.toContain('INTERNAL:');
      expect(JSON.stringify(res.body), path).not.toContain('note_added');
    }

    // a third party gets the same wall
    expect((await req(otherCustomer.cookie).get(`/api/tickets/${ticket.id}`)).status).toBe(404);
    // while the staff member still sees it
    const staffView = await req(agent.cookie).get(`/api/tickets/${ticket.id}/comments`);
    expect(staffView.body.data).toHaveLength(1);
  });
});

describe('input validation and error hygiene', () => {
  it('returns a validation error for malformed ids instead of leaking internals', async () => {
    const { cookie } = await createSession('agent', 'val-id');
    for (const path of [
      '/api/tickets/not-a-uuid',
      '/api/tickets/not-a-uuid/comments',
      '/api/tickets/not-a-uuid/events'
    ]) {
      const res = await req(cookie).get(path);
      expect(res.status, path).toBe(400);
      expect(JSON.stringify(res.body.error.details)).toMatch(/Invalid id/i);
    }
  });

  it('returns 404 for a well-formed but unknown id', async () => {
    const { cookie } = await createSession('agent', 'val-404');
    const res = await req(cookie).get('/api/tickets/00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });

  it('rejects malformed JSON with a 400, not a 500', async () => {
    const { cookie } = await createSession('customer', 'val-json');
    const res = await req(cookie)
      .post('/api/tickets')
      .set('Content-Type', 'application/json')
      .send('{"subject": ');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/JSON/i);
  });

  it('rejects oversized payloads with a 413', async () => {
    const { cookie } = await createSession('customer', 'val-big');
    // express.json limit is 100kb; exceed it outright so body parsing refuses
    const res = await req(cookie)
      .post('/api/tickets')
      .send({ subject: 'BIG', body: 'x'.repeat(120_000) });
    expect(res.status).toBe(413);
  });

  it('never returns a password hash in any response', async () => {
    const admin = await createSession('admin', 'val-pw');
    const list = await req(admin.cookie).get('/api/auth/users');
    expect(JSON.stringify(list.body)).not.toMatch(/password/i);
    const dash = await req(admin.cookie).get('/api/dashboard');
    expect(JSON.stringify(dash.body)).not.toMatch(/password/i);
    const tickets = await req(admin.cookie).get('/api/tickets?pageSize=5');
    expect(JSON.stringify(tickets.body)).not.toMatch(/password/i);
  });

  it('escapes the health probe from auth requirements', async () => {
    const res = await req().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.service).toBe('helpdesk-ticketing');
  });
});
