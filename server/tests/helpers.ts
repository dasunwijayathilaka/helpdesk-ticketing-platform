import request from 'supertest';
import { createApp } from '../app';
import { query } from '../db/pool';
import { hashPassword } from '../lib/password';
import type { Role } from '../modules/auth/types';

export const app = createApp();

let counter = 0;
export function nextId(prefix = 'x'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  role: Role;
  displayName: string;
}

export async function createUser(role: Role, label = 'user'): Promise<TestUser> {
  const email = `${label}-${nextId()}@help.test.local`;
  const password = 'TestPass!2345';
  const displayName = `${label}-${counter}`;
  const hash = await hashPassword(password);
  const result = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1,$2,$3,$4) RETURNING id',
    [email, hash, displayName, role]
  );
  return { id: result.rows[0].id, email, password, role, displayName };
}

export async function login(user: TestUser): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .set('X-Requested-With', 'XMLHttpRequest')
    .send({ email: user.email, password: user.password });
  if (res.status !== 201) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

export async function createSession(role: Role, label = 'user') {
  const user = await createUser(role, label);
  const cookie = await login(user);
  return { user, cookie };
}

/** Authenticated request helper (also satisfies the CSRF custom-header rule). */
export function req(cookie?: string) {
  const builder = request(app);
  const make = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => (path: string) => {
    const test = builder[method](path);
    if (cookie) test.set('Cookie', cookie);
    test.set('X-Requested-With', 'XMLHttpRequest');
    return test;
  };
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}

/** Opens a ticket through the public API as the given session's user. */
export async function createTicket(
  cookie: string,
  options: { subject?: string; body?: string; category?: string; priority?: string } = {}
): Promise<{ id: string; ticket_no: number; subject: string }> {
  const res = await req(cookie).post('/api/tickets').send({
    subject: options.subject ?? `Ticket ${nextId('T')}`,
    body: options.body ?? 'Synthetic test ticket description.',
    category: options.category ?? 'question',
    priority: options.priority ?? 'normal'
  });
  if (res.status !== 201) throw new Error(`createTicket failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; ticket_no: number; subject: string };
}

/** Posts a comment (optionally internal) on a ticket. */
export async function addComment(
  cookie: string,
  ticketId: string,
  body: string,
  isInternal = false
): Promise<{ status: number; id?: string }> {
  const res = await req(cookie).post(`/api/tickets/${ticketId}/comments`).send({ body, isInternal });
  return { status: res.status, id: res.body?.data?.id };
}

/** ISO timestamp offset from now, in hours (negative = past). */
export function inHours(hours: number): string {
  return new Date(Date.now() + hours * 3600_000).toISOString();
}
