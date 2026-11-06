/**
 * Interactive browser E2E against the production build (port 3007).
 *
 * Lifecycle exercised through the real UI, end to end:
 *   customer opens a ticket -> agent claims it -> public reply + internal note ->
 *   triage (priority, status to resolved) -> customer replies again without ever
 *   seeing the internal note -> agent closes the ticket (conversation locked) ->
 *   agent reopens it -> admin manages users -> mobile layout checks.
 * Every artefact carries a unique marker; the run deletes its own residue from
 * the database at the end, so a re-run never collides and never touches the
 * seeded dataset.
 *
 * Usage: node scripts/e2e-ui.mjs <baseURL>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const baseURL = process.argv[2];
if (!baseURL) {
  console.error('Usage: node scripts/e2e-ui.mjs <baseURL>');
  process.exit(2);
}
for (const dir of ['customer', 'agent', 'admin', 'mobile']) {
  fs.mkdirSync(`docs/screenshots/${dir}`, { recursive: true });
}

const PASS = process.env.E2E_PASSWORD ?? 'LocalDemo!2026';
const marker = `E2E ${Date.now()}`;
const ticketSubject = `${marker} VPN drops after 10 minutes`;
const e2eUserEmail = `e2e-user-${Date.now()}@help.test.local`;

const report = { checks: [], consoleErrors: [], pageErrors: [], failedRequests: [], marker, ticketSubject };
const failures = [];
/** 404s the suite provokes on purpose (foreign ticket fetch) are not defects. */
const expectedFailures = [];
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) report.consoleErrors.push(m.text().slice(0, 200));
});
page.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 200)));
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().includes('/api/auth/me')) {
    const path = r.url().replace(baseURL, '');
    if (expectedFailures.some((frag) => path.includes(frag))) return;
    report.failedRequests.push(`${r.status()} ${path}`);
  }
});

async function login(email) {
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', email);
  await page.fill('#password', PASS);
  await page.click('button[type="submit"]');
  try {
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  } catch (err) {
    // Surface the page's own error (e.g. the production login limiter) rather
    // than a bare navigation timeout, which hides the real cause.
    const banner = await page.locator('.alert-error').first().textContent().catch(() => '');
    throw new Error(`login as ${email} did not navigate: ${(banner ?? '').trim() || 'no error banner shown'}`);
  }
}
async function logout() {
  await page.click('button:has-text("Sign out")');
  await page.waitForURL(/\/login/, { timeout: 15000 });
}
/** Waits for a locator to appear; returns whether it did. Data on these pages
 *  loads asynchronously after the route renders, so positive assertions must
 *  wait rather than count immediately. */
async function eventually(locator, timeout = 10000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}
/** Waits until the app has navigated to a ticket detail route. */
async function waitForDetail() {
  await page.waitForURL((u) => /\/tickets\/[0-9a-f]{8}-[0-9a-f]{4}/.test(u.pathname), { timeout: 15000 });
  await page.waitForSelector('.page-header h1', { timeout: 10000 });
}
async function expectAlert(kind, text) {
  const banner = page.locator(`.alert-${kind}`).first();
  const ok = (await eventually(banner, 8000)) && (await banner.textContent())?.includes(text);
  await page.locator('.alert-success .alert-close').first().click().catch(() => {});
  return ok;
}
let ticketURL = '';

try {
  /* ---------------- 1. customer: login + dashboard ------------------------ */
  await login('customer@help.local');
  check('customer login lands on My tickets', (await page.textContent('h1')).includes('My tickets'));
  const cNav = await page.locator('.nav-link').allTextContents();
  check('customer nav includes Tickets and excludes Users',
    cNav.some((t) => t.includes('Tickets')) && !cNav.some((t) => t.includes('Users')),
    JSON.stringify(cNav));
  check('customer dashboard renders stat cards', (await page.locator('.stat-card').count()) >= 5);
  check('dashboard shows the waiting-for-an-agent stat',
    (await page.locator('.stat-label', { hasText: 'Waiting for an agent' }).count()) === 1);
  check('customer dashboard has no agent workload card',
    (await page.locator('.card-header h2', { hasText: 'Agent workload' }).count()) === 0);
  await page.screenshot({ path: 'docs/screenshots/customer/dashboard.png', fullPage: true });

  /* ---------------- 2. customer: open a ticket (real form) ---------------- */
  await page.goto(`${baseURL}/tickets/new`, { waitUntil: 'networkidle' });
  await page.fill('#nt-subject', ticketSubject);
  await page.selectOption('#nt-category', 'access');
  await page.selectOption('#nt-priority', 'urgent');
  await page.fill('#nt-body', 'Created by the E2E suite: the tunnel renegotiates every 10 minutes and drops all sessions.');
  await page.click('button:has-text("Open ticket")');
  await waitForDetail();
  ticketURL = page.url();
  check('submitting the form lands on the ticket detail page',
    (await page.textContent('h1')).includes(marker));
  check('new ticket shows its HD number', /HD-\d{4,}/.test((await page.textContent('.page-header')).match(/HD-\d+/)?.[0] ?? ''));
  check('new ticket is open', (await page.locator('.badge', { hasText: 'open' }).count()) >= 1);
  check('new ticket starts unassigned', (await page.locator('.badge-warning', { hasText: 'unassigned' }).count()) === 1);
  check('customer sees no triage controls', (await page.locator('#status-select').count()) === 0);
  check('customer sees no claim button', (await page.locator('#btn-claim').count()) === 0);
  check('customer cannot flag internal notes', (await page.locator('#comment-internal').count()) === 0);
  check('activity records the ticket creation',
    await eventually(page.locator('.steps-list', { hasText: 'opened this ticket' })));
  await page.screenshot({ path: 'docs/screenshots/customer/ticket-created.png', fullPage: true });

  /* ---------------- 3. customer: first public reply ----------------------- */
  await page.fill('#comment-body', `${marker} first message from the customer.`);
  await page.click('#btn-post-reply');
  check('customer reply confirms with a success banner', await expectAlert('success', 'Reply posted'));
  check('the reply appears in the thread',
    await eventually(page.locator('.detail-item', { hasText: 'first message from the customer' })));
  check('thread counts the single message', (await page.textContent('.card-header:has-text("Conversation")')).includes('1 messages'));

  /* ---------------- 4. customer: list + filters --------------------------- */
  await page.goto(`${baseURL}/tickets`, { waitUntil: 'networkidle' });
  await page.fill('#filter-search', marker);
  await page.click('button[type="submit"]');
  const markerRow = page.locator(`tbody tr:has-text(${JSON.stringify(marker)})`);
  check('searching by marker finds the new ticket', await eventually(markerRow));
  // wait for the filtered response instead of asserting over stale rows
  await page
    .waitForFunction(() => document.querySelectorAll('tbody tr').length === 1, null, { timeout: 8000 })
    .catch(() => {});
  const searchRows = await page.locator('tbody tr').count();
  check('no other customer ticket leaks into the results', searchRows === 1, `rows=${searchRows}`);
  await page.selectOption('#filter-status', 'closed');
  await page
    .waitForFunction(
      (m) => ![...document.querySelectorAll('tbody tr')].some((r) => (r.innerText ?? '').includes(m)),
      marker,
      { timeout: 8000 }
    )
    .catch(() => {});
  check('status filter hides the still-open ticket',
    (await page.locator('tbody tr', { hasText: marker }).count()) === 0);
  await page.click('#btn-clear-filters');
  check('clearing filters restores the queue view', await eventually(markerRow));
  await logout();

  /* ---------------- 5. agent: dashboard + queue --------------------------- */
  await login('agent@help.local');
  check('agent login lands on the Support dashboard', (await page.textContent('h1')).includes('Support dashboard'));
  const aNav = await page.locator('.nav-link').allTextContents();
  check('agent nav excludes Users', !aNav.some((t) => t.includes('Users')), JSON.stringify(aNav));
  check('agent dashboard renders the workload card',
    await eventually(page.locator('.card-header h2', { hasText: 'Agent workload' })));
  check('agent dashboard shows mine-assigned stat',
    (await page.locator('.stat-label', { hasText: 'Assigned to me' }).count()) === 1);
  await page.screenshot({ path: 'docs/screenshots/agent/dashboard.png', fullPage: true });

  await page.goto(`${baseURL}/tickets`, { waitUntil: 'networkidle' });
  await page.selectOption('#filter-scope', 'unassigned');
  await page.fill('#filter-search', marker);
  await page.click('button[type="submit"]');
  check('unassigned queue surfaces the new ticket', await eventually(markerRow));

  /* ---------------- 6. agent: claim + triage ------------------------------ */
  await markerRow.first().locator('a').first().click();
  await waitForDetail();
  check('agent opens the ticket detail', (await page.textContent('h1')).includes(marker));
  await page.click('#btn-claim');
  check('claiming confirms with a success banner', await expectAlert('success', 'Ticket assigned to you'));
  check('claimed ticket shows the agent as assignee',
    await eventually(page.locator('.page-header', { hasText: 'Assigned to Alex Agent' })));
  check('claim button is hidden once assigned', !(await page.locator('#btn-claim').isVisible().catch(() => false)));
  check('triage controls are visible to agents', (await page.locator('#status-select').count()) === 1);

  await page.selectOption('#status-select', 'in_progress');
  check('status change confirms and re-renders', await expectAlert('success', 'Status changed to in progress'));
  check('status badge shows in progress', await eventually(page.locator('.badge-info', { hasText: 'in progress' })));

  await page.selectOption('#priority-select', 'high');
  check('priority change confirms', await expectAlert('success', 'Priority changed to high'));
  await page.screenshot({ path: 'docs/screenshots/agent/triage.png', fullPage: true });

  /* ---------------- 7. agent: public reply + internal note ---------------- */
  await page.fill('#comment-body', `${marker} public reply: we are investigating the tunnel logs.`);
  await page.click('#btn-post-reply');
  check('agent public reply posts', await expectAlert('success', 'Reply posted'));
  await page.check('#comment-internal');
  await page.fill('#comment-body', `${marker} INTERNAL misconfiguration on the customer gateway.`);
  await page.click('#btn-post-reply');
  check('agent internal note posts', await expectAlert('success', 'Reply posted'));
  const internalRow = page.locator('.detail-item', { hasText: 'INTERNAL misconfiguration' });
  check('internal note renders for the agent with its badge',
    (await eventually(internalRow)) && (await internalRow.locator('.badge-warning', { hasText: 'internal note' }).count()) === 1);
  check('staff thread counts all three messages',
    (await page.textContent('.card-header:has-text("Conversation")')).includes('3 messages'));

  /* ---------------- 8. agent: resolve ------------------------------------- */
  await page.selectOption('#status-select', 'resolved');
  check('resolving confirms and shows the resolved badge',
    (await expectAlert('success', 'Status changed to resolved')) &&
      (await eventually(page.locator('.badge-success', { hasText: 'resolved' }))));
  check('activity timeline records status changes',
    await eventually(page.locator('.steps-list', { hasText: 'changed status from in progress to resolved' })));
  check('activity timeline records the assignment',
    (await page.locator('.steps-list', { hasText: 'assigned this ticket to Alex Agent' }).count()) === 1);
  await logout();

  /* ---------------- 9. stranger: isolation -------------------------------- */
  await login('customer2@help.local');
  await page.goto(`${baseURL}/tickets`, { waitUntil: 'networkidle' });
  await page.fill('#filter-search', marker);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  const strangerBody = await page.locator('body').innerText();
  check("another customer's ticket never appears in search", strangerBody.includes(marker) === false);
  await page.goto(`${baseURL}/dashboard`, { waitUntil: 'networkidle' });
  check("another customer's dashboard stays clean",
    !(await page.locator('body').innerText()).includes(marker));
  expectedFailures.push(`/api/tickets/`);
  await page.goto(ticketURL, { waitUntil: 'networkidle' });
  check('foreign ticket detail is refused to a stranger',
    await eventually(page.locator('.alert-error', { hasText: 'Ticket not found' })));
  check('the refusal leaks no ticket content', !(await page.locator('body').innerText()).includes(marker));
  expectedFailures.pop();
  await logout();

  /* ---------------- 10. customer: public surface only --------------------- */
  await login('customer@help.local');
  await page.goto(ticketURL, { waitUntil: 'networkidle' });
  const custBody = await page.locator('body').innerText();
  check('customer sees the agent public reply', custBody.includes('investigating the tunnel logs'));
  check('customer never sees the internal note', !custBody.includes('INTERNAL misconfiguration'));
  check('customer thread excludes internal notes (2 messages)',
    (await page.textContent('.card-header:has-text("Conversation")')).includes('2 messages'));
  check('customer activity excludes internal-note events',
    !(await page.locator('.steps-list').innerText()).includes('internal note'));
  check('resolved ticket is still open for customer replies',
    (await page.locator('#btn-post-reply').count()) === 1);
  await page.fill('#comment-body', `${marker} confirmed, the gateway firmware was outdated.`);
  await page.click('#btn-post-reply');
  check('customer can reply on a resolved ticket', await expectAlert('success', 'Reply posted'));
  await logout();

  /* ---------------- 11. agent: close locks the conversation --------------- */
  await login('agent@help.local');
  await page.goto(ticketURL, { waitUntil: 'networkidle' });
  await page.selectOption('#status-select', 'closed');
  check('closing confirms', await expectAlert('success', 'Status changed to closed'));
  check('closed ticket shows the closed badge', await eventually(page.locator('.badge-muted', { hasText: 'closed' })));
  check('closed ticket hides the reply form',
    (await page.locator('#btn-post-reply').count()) === 0 &&
      (await page.locator('#closed-hint').count()) === 1);
  await page.screenshot({ path: 'docs/screenshots/agent/closed.png', fullPage: true });

  await page.selectOption('#status-select', 'open');
  check('reopening confirms', await expectAlert('success', 'Status changed to open'));
  check('reopened ticket offers the reply form again', await eventually(page.locator('#btn-post-reply')));
  check('reopen clears the resolved timestamp panel',
    (await page.locator('.detail-label', { hasText: 'Resolved' }).count()) === 0);
  await logout();

  /* ---------------- 12. admin: user management ---------------------------- */
  await login('admin@help.local');
  check('admin dashboard renders for the admin role', (await page.textContent('h1')).includes('Support dashboard'));
  check('admin nav includes Users', (await page.locator('.nav-link').allTextContents()).some((t) => t.includes('Users')));
  await page.screenshot({ path: 'docs/screenshots/admin/dashboard.png', fullPage: true });

  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  const userRows = await page.locator('table.data tbody tr').count();
  check('admin can list users', userRows >= 5, `rows=${userRows}`);
  check('user list does not leak password hashes',
    !(await page.locator('body').innerText()).match(/password_hash|scrypt\$/));

  await page.click('#btn-new-user');
  await page.waitForSelector('.modal #u-email');
  await page.fill('.modal #u-email', e2eUserEmail);
  await page.fill('.modal #u-name', 'E2E Created Agent');
  await page.selectOption('.modal #u-role', 'agent');
  await page.fill('.modal #u-password', 'NewPass!1234');
  await page.click('.modal #btn-save-user');
  check('creating a user confirms with a success banner', await expectAlert('success', 'User created'));
  const userRow = page.locator(`tr:has-text("${e2eUserEmail}")`);
  check('new user appears in the table', await eventually(userRow));

  await userRow.first().locator('button:has-text("Edit")').click();
  await page.waitForSelector('.modal #u-name');
  await page.fill('.modal #u-name', 'E2E Renamed Agent');
  await page.click('.modal #btn-save-user');
  check('editing a user confirms and renames the row',
    (await expectAlert('success', 'User updated')) && (await eventually(page.locator('tr:has-text("E2E Renamed Agent")'))));
  check('the current admin cannot deactivate themselves',
    (await page.locator('tr', { hasText: 'admin@help.local' }).locator('button:has-text("Edit")').first().isDisabled()));
  await page.screenshot({ path: 'docs/screenshots/admin/users.png', fullPage: true });
  await logout();

  /* ---------------- 13. customer route guard ------------------------------ */
  await login('customer@help.local');
  await page.goto(`${baseURL}/users`, { waitUntil: 'networkidle' });
  const guardText = await page.locator('h2, h1').allTextContents();
  check('customer visiting /users gets the not-found page', guardText.some((t) => /not found/i.test(t)));

  /* ---------------- 14. responsive / mobile ------------------------------- */
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await mobile.newPage();
  mp.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 200)));
  await mp.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await mp.fill('#email', 'customer@help.local');
  await mp.fill('#password', PASS);
  await mp.click('button[type="submit"]');
  await mp.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  check('mobile: hamburger toggle is visible', await mp.locator('.menu-toggle').isVisible());
  const sidebarHidden = await mp.evaluate(() => {
    const el = document.querySelector('.sidebar');
    return el ? getComputedStyle(el).transform !== 'none' : false;
  });
  check('mobile: sidebar starts collapsed off-canvas', sidebarHidden);
  const overflowDash = await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('mobile: no horizontal overflow on dashboard', overflowDash);
  await mp.screenshot({ path: 'docs/screenshots/mobile/dashboard.png', fullPage: true });
  await mp.click('.menu-toggle');
  await mp.waitForTimeout(400);
  check('mobile: toggling opens the navigation', (await mp.locator('.sidebar.open').count()) === 1);
  await mp.screenshot({ path: 'docs/screenshots/mobile/nav-open.png', fullPage: true });
  await mp.click('.sidebar .nav-link:has-text("Tickets")');
  await mp.waitForURL(/\/tickets/, { timeout: 10000 });
  await mp.waitForTimeout(600);
  const overflowList = await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('mobile: no horizontal overflow on the ticket list', overflowList);
  await mp.screenshot({ path: 'docs/screenshots/mobile/tickets.png', fullPage: true });
  await mobile.close();
} catch (err) {
  check('E2E completed without an unhandled error', false, String(err).slice(0, 300));
  await page.screenshot({ path: 'docs/screenshots/e2e-failure.png', fullPage: true }).catch(() => {});
} finally {
  await ctx.close().catch(() => {});
  await browser.close().catch(() => {});
}

/* ---------------- 15. cleanup: delete this run's own residue -------------- */
try {
  process.loadEnvFile('.env');
} catch {
  /* environment already provided */
}
try {
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  let deleted = { tickets: 0, users: 0, left: -1, seeded: -1 };
  try {
    await client.query('BEGIN');
    const t = await client.query('DELETE FROM tickets WHERE subject LIKE $1', [`%${marker}%`]);
    const u = await client.query('DELETE FROM users WHERE lower(email) = lower($1)', [e2eUserEmail]);
    await client.query('COMMIT');
    deleted.tickets = t.rowCount;
    deleted.users = u.rowCount;
    const left = await client.query('SELECT count(*)::int AS n FROM tickets WHERE subject LIKE $1', [`%${marker}%`]);
    const seeded = await client.query(
      `SELECT count(*)::int AS n FROM tickets WHERE subject NOT LIKE $1`,
      [`%${marker}%`]
    );
    deleted.left = left.rows[0].n;
    deleted.seeded = seeded.rows[0].n;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
  check('cleanup removed the marker ticket', deleted.tickets >= 1, `deleted=${deleted.tickets}`);
  check('cleanup removed the E2E user', deleted.users === 1, `deleted=${deleted.users}`);
  check('no marker residue remains', deleted.left === 0, `left=${deleted.left}`);
  check('seeded dataset is intact after the run', deleted.seeded === 8, `tickets=${deleted.seeded}`);
} catch (err) {
  check('cleanup completed', false, String(err).slice(0, 200));
}

report.failureCount = failures.length;
console.log('\n' + JSON.stringify(report, null, 2));
console.log(`\nE2E: ${report.checks.length - failures.length}/${report.checks.length} checks passed`);
if (report.consoleErrors.length || report.pageErrors.length) {
  console.log('BROWSER ERRORS:', JSON.stringify({ console: report.consoleErrors, page: report.pageErrors }));
}
process.exit(failures.length ? 1 : 0);
