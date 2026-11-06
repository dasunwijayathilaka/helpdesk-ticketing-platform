import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createSession, createUser, login, req } from './helpers';

describe('authentication', () => {
  it('logs in with valid credentials and returns a safe user', async () => {
    const user = await createUser('agent', 'auth-ok');
    const res = await req().post('/api/auth/login').send({ email: user.email, password: user.password });
    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(user.email);
    expect(res.body.data.role).toBe('agent');
    expect(JSON.stringify(res.body.data)).not.toMatch(/password/i);
    expect(res.headers['set-cookie']).toBeTruthy();
  });

  it('rejects a wrong password with a generic message (no user enumeration)', async () => {
    const user = await createUser('customer', 'auth-bad');
    const res = await req().post('/api/auth/login').send({ email: user.email, password: 'WrongPass!999' });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/Invalid email or password/i);
  });

  it('rejects an unknown email with the identical message', async () => {
    const res = await req()
      .post('/api/auth/login')
      .send({ email: `ghost-${Date.now()}@help.test.local`, password: 'Whatever123' });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/Invalid email or password/i);
  });

  it('validates the login payload', async () => {
    const res = await req().post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toMatch(/Invalid email/i);
  });

  it('returns the current session for a logged-in user', async () => {
    const { cookie, user } = await createSession('customer', 'auth-me');
    const res = await req(cookie).get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(user.id);
    expect(res.body.data.role).toBe('customer');
  });

  it('requires authentication for /me and for protected resources', async () => {
    expect((await req().get('/api/auth/me')).status).toBe(401);
    expect((await req().get('/api/tickets')).status).toBe(401);
    expect((await req().get('/api/dashboard')).status).toBe(401);
  });

  it('logs out by destroying the session', async () => {
    const { cookie } = await createSession('agent', 'auth-out');
    expect((await req(cookie).get('/api/auth/me')).status).toBe(200);
    expect((await req(cookie).post('/api/auth/logout')).status).toBe(200);
    expect((await req(cookie).get('/api/auth/me')).status).toBe(401);
  });

  it('deactivates a user and revokes their sessions', async () => {
    const admin = await createSession('admin', 'auth-deact-admin');
    const target = await createSession('agent', 'auth-deact-target');
    const patch = await req(admin.cookie)
      .patch(`/api/auth/users/${target.user.id}`)
      .send({ isActive: false });
    expect(patch.status).toBe(200);
    expect(patch.body.data.isActive).toBe(false);
    // the live session must be gone
    expect((await req(target.cookie).get('/api/auth/me')).status).toBe(401);
    // and a fresh login is refused
    const relogin = await req()
      .post('/api/auth/login')
      .send({ email: target.user.email, password: target.user.password });
    expect(relogin.status).toBe(403);
    expect(relogin.body.error.message).toMatch(/deactivated/i);
  });
});

describe('user management (admin only)', () => {
  it('lets an admin create, read and update users', async () => {
    const admin = await createSession('admin', 'um-admin');
    const email = `new-${Date.now()}@help.test.local`;
    const created = await req(admin.cookie).post('/api/auth/users').send({
      email,
      password: 'NewPass!2345',
      displayName: 'Newly Created',
      role: 'customer'
    });
    expect(created.status).toBe(201);
    expect(created.body.data.role).toBe('customer');

    const list = await req(admin.cookie).get('/api/auth/users');
    expect(list.status).toBe(200);
    expect(list.body.data.some((u: { email: string }) => u.email === email)).toBe(true);
    expect(JSON.stringify(list.body)).not.toMatch(/password_hash/i);

    const renamed = await req(admin.cookie)
      .patch(`/api/auth/users/${created.body.data.id}`)
      .send({ displayName: 'Renamed Person' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.displayName).toBe('Renamed Person');
  });

  it('refuses duplicate emails with a conflict', async () => {
    const admin = await createSession('admin', 'um-dup');
    const email = `dup-${Date.now()}@help.test.local`;
    const payload = { email, password: 'NewPass!2345', displayName: 'Dup User', role: 'customer' };
    expect((await req(admin.cookie).post('/api/auth/users').send(payload)).status).toBe(201);
    const again = await req(admin.cookie).post('/api/auth/users').send(payload);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/already exists/i);
  });

  it('blocks non-admins from listing or creating users', async () => {
    for (const role of ['agent', 'customer'] as const) {
      const { cookie } = await createSession(role, `um-${role}`);
      expect((await req(cookie).get('/api/auth/users')).status, role).toBe(403);
      const res = await req(cookie).post('/api/auth/users').send({
        email: `nope-${Date.now()}@help.test.local`,
        password: 'NewPass!2345',
        displayName: 'Nope',
        role: 'customer'
      });
      expect(res.status, role).toBe(403);
    }
  });

  it('prevents an admin from deactivating or re-roling their own account', async () => {
    const { cookie, user } = await createSession('admin', 'um-self');
    expect((await req(cookie).patch(`/api/auth/users/${user.id}`).send({ isActive: false })).status).toBe(400);
    expect((await req(cookie).patch(`/api/auth/users/${user.id}`).send({ role: 'customer' })).status).toBe(400);
  });

  it('returns 404 when patching an unknown user id', async () => {
    const admin = await createSession('admin', 'um-404');
    const res = await req(admin.cookie)
      .patch('/api/auth/users/00000000-0000-4000-8000-000000000000')
      .send({ displayName: 'Ghost' });
    expect(res.status).toBe(404);
  });

  it('rejects an empty user update', async () => {
    const admin = await createSession('admin', 'um-empty');
    const target = await createUser('customer', 'um-empty-target');
    const res = await req(admin.cookie).patch(`/api/auth/users/${target.id}`).send({});
    expect(res.status).toBe(400);
  });

  it('accepts every legal role change', async () => {
    const admin = await createSession('admin', 'um-role');
    const target = await createUser('customer', 'um-role-target');
    for (const role of ['agent', 'admin', 'customer'] as const) {
      const res = await req(admin.cookie).patch(`/api/auth/users/${target.id}`).send({ role });
      expect(res.status, role).toBe(200);
      expect(res.body.data.role, role).toBe(role);
    }
  });
});

describe('agent directory for assignment', () => {
  it('lets agents and admins list active support staff without emails', async () => {
    for (const role of ['admin', 'agent'] as const) {
      const { cookie } = await createSession(role, `dir-${role}`);
      const res = await req(cookie).get('/api/auth/agents');
      expect(res.status, role).toBe(200);
      for (const row of res.body.data as Array<{ id: string; displayName: string; email?: string }>) {
        expect(row.id, role).toBeTruthy();
        expect(row.displayName, role).toBeTruthy();
        expect(row.email, role).toBeUndefined();
      }
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    }
  });

  it('blocks customers from browsing the staff directory', async () => {
    const { cookie } = await createSession('customer', 'dir-customer');
    expect((await req(cookie).get('/api/auth/agents')).status).toBe(403);
    expect((await req().get('/api/auth/agents')).status).toBe(401);
  });
});

describe('login rate limiting', () => {
  // The shared test app raises the limit to 10000 (config.ts, test env), so the
  // limiter is exercised on a dedicated app instance with a real-world limit.
  const limitedApp = createApp({ rateLimitAuth: 5 });
  const attempt = (email: string, password: string) =>
    request(limitedApp)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email, password });

  it('returns 429 after repeated failed logins for one email', async () => {
    const user = await createUser('customer', 'rl-customer');
    let sawTooMany = false;
    for (let i = 0; i < 7; i += 1) {
      const res = await attempt(user.email, 'WrongPass!999');
      if (res.status === 429) {
        sawTooMany = true;
        break;
      }
      expect(res.status).toBe(401);
    }
    expect(sawTooMany).toBe(true);
  });

  it('keys the limit per email, so one address cannot lock out another', async () => {
    const app2 = createApp({ rateLimitAuth: 3 });
    const tryLogin = (email: string, password: string) =>
      request(app2)
        .post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password });

    const attacker = await createUser('customer', 'rl-a');
    const other = await createUser('customer', 'rl-b');
    for (let i = 0; i < 5; i += 1) await tryLogin(attacker.email, 'nope');

    // the attacker's address is now throttled...
    expect((await tryLogin(attacker.email, 'nope')).status).toBe(429);
    // ...but the other address still logs in successfully
    const ok = await tryLogin(other.email, other.password);
    expect(ok.status).toBe(201);
  });

  it('still accepts correct credentials below the threshold', async () => {
    const user = await createUser('agent', 'rl-ok');
    expect((await attempt(user.email, user.password)).status).toBe(201);
    expect(await login(user)).toBeTruthy();
  });
});
