/**
 * QA cycle 5 browser checks (role-based UI, stale state, failure handling).
 * Sessions are created by signing a JWT with the test server's JWT_SECRET, so no passwords are typed or stored.
 *   E2E_BASE_URL=http://localhost:3001 JWT_SECRET=... npx playwright test e2e/qa5-ui.spec.ts
 * Needs the seeded demo users (deploy/seed-demo.sql) in the test database.
 */
import { test, expect, Page, BrowserContext } from '@playwright/test';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const jwt = require('../server/node_modules/jsonwebtoken');
const SECRET = process.env.JWT_SECRET || '';
const API = (process.env.E2E_BASE_URL || 'http://localhost:5173') + '/api';

const USERS = {
  admin: { id: '00000000-0000-0000-0000-000000000001', email: 'admin@test.local' },
  priya: { id: 'd0000000-0000-4000-8000-000000000101', email: 'priya@demo.sclab.local' },
  rahul: { id: 'd0000000-0000-4000-8000-000000000104', email: 'rahul@demo.sclab.local' },
};
const token = (u: { id: string; email: string }, extra: object = {}) => jwt.sign({ userId: u.id, email: u.email, ...extra }, SECRET, { expiresIn: '2h' });

async function as(context: BrowserContext, tok: string) {
  await context.addInitScript((t) => localStorage.setItem('auth_token', t), tok);
}
async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  const remind = page.getByText('Remind Me in 14 Days');
  if (await remind.count()) await remind.click();
}
async function api(method: string, path: string, tok: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}

test.beforeAll(() => { if (!SECRET) throw new Error('JWT_SECRET must match the test server'); });

test('QA5-UI-01 member dashboard shows the member workspace and no admin navigation', async ({ page, context }) => {
  await as(context, token(USERS.priya));
  await page.goto('/dashboard');
  await settle(page);
  await expect(page.getByRole('heading', { name: /your lab workspace/i })).toBeVisible();
  const nav = page.locator('nav, aside');
  await expect(nav.getByText('Manage Users', { exact: true })).toHaveCount(0);
  await expect(nav.getByText('Project Progress', { exact: true })).toHaveCount(0);
});

test('QA5-UI-02 member typing an admin URL is sent back to the dashboard without admin data loading', async ({ page, context }) => {
  await as(context, token(USERS.priya));
  const adminCalls: string[] = [];
  page.on('request', (r) => { if (/\/api\/admin\/users|\/api\/project-progress/.test(r.url())) adminCalls.push(r.url()); });
  for (const path of ['/admin/users', '/project-progress', '/admin/settings']) {
    await page.goto(path);
    await settle(page);
    await expect(page).toHaveURL(/\/dashboard$/);
  }
  expect(adminCalls).toEqual([]);
});

test('QA5-UI-03 admin dashboard shows the operations overview', async ({ page, context }) => {
  await as(context, token(USERS.admin));
  await page.goto('/dashboard');
  await settle(page);
  await expect(page.getByRole('heading', { name: /lab operations overview/i })).toBeVisible();
});

test('QA5-UI-04 My Projects lists only the projects the member is mapped to', async ({ page, context }) => {
  const tok = token(USERS.priya);
  const mine = await api('GET', '/projects/mine', tok);
  const all = await api('GET', '/projects', token(USERS.admin));
  await as(context, tok);
  await page.goto('/my-projects');
  await settle(page);
  for (const p of mine.data) await expect(page.getByText(p.project_title).first()).toBeVisible();
  const others = (all.data?.projects || all.data || []).filter((p: any) => !mine.data.some((m: any) => m.id === p.id)).slice(0, 5);
  for (const p of others) await expect(page.getByText(p.project_title, { exact: true })).toHaveCount(0);
});

test('QA5-UI-05 revoking project access while My Projects is open: after refresh the project is gone', async ({ page, context }) => {
  const admin = token(USERS.admin);
  const created = await api('POST', '/projects', admin, { project_title: `QA5 UI revoke ${Date.now()}` });
  expect(created.status).toBe(201);
  const pid = created.data.id;
  await api('PUT', `/projects/${pid}/members`, admin, { members: [{ user_id: USERS.rahul.id, can_view: true, can_view_overview: true }] });
  await as(context, token(USERS.rahul));
  await page.goto('/my-projects');
  await settle(page);
  await expect(page.getByText(created.data.project_title).first()).toBeVisible();
  await api('PUT', `/projects/${pid}/members`, admin, { members: [] });
  await page.reload();
  await settle(page);
  await expect(page.getByText(created.data.project_title)).toHaveCount(0);
  await api('DELETE', `/projects/${pid}`, admin);
});

test('QA5-UI-06 markup typed into a to-do item is shown as text and never executed', async ({ page, context }) => {
  const tok = token(USERS.rahul);
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const added = await api('POST', `/daily-todos/day/${today}/items`, tok, { title: 'QA5 <img src=x onerror="window.__qa5=1"> check' });
  await as(context, tok);
  await page.goto('/dashboard');
  await settle(page);
  await expect(page.getByText(/QA5 .*check/).first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).__qa5)).toBeUndefined();
  await api('DELETE', `/daily-todos/items/${added.data.id}`, tok);
});

test('QA5-UI-07 an expired session is sent to the login page', async ({ page, context }) => {
  const expired = jwt.sign({ userId: USERS.priya.id, email: USERS.priya.email, iat: Math.floor(Date.now() / 1000) - 7300 }, SECRET, { expiresIn: '2h' });
  await as(context, expired);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/login/);
});

test('QA5-UI-08 dashboard API failure shows an error with retry, not a blank or misleading page', async ({ page, context }) => {
  await as(context, token(USERS.priya));
  let fail = true;
  await page.route(/\/api\/dashboard\/overview/, (route) => (fail ? route.fulfill({ status: 500, body: '{"error":"x"}', contentType: 'application/json' }) : route.continue()));
  await page.goto('/dashboard');
  await settle(page);
  await expect(page.getByText(/couldn.t load the dashboard/i)).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: /try again/i }).click();
  await expect(page.getByRole('heading', { name: /your lab workspace/i })).toBeVisible();
});

test('QA5-UI-09 member Work Overview lists only the member\'s own work', async ({ page, context }) => {
  const tok = token(USERS.priya);
  const own = await api('GET', '/work', tok);
  const ownTitles = new Set((Array.isArray(own.data) ? own.data : own.data?.data || []).map((w: any) => w.work_title));
  const allRows = await api('GET', '/admin/work/overview', token(USERS.admin));
  const foreign = (allRows.data?.workData || []).filter((w: any) => w.user_id !== USERS.priya.id && !ownTitles.has(w.work_title)).slice(0, 5);
  await as(context, tok);
  await page.goto('/work-overview');
  await settle(page);
  for (const w of foreign) await expect(page.getByText(w.work_title, { exact: true })).toHaveCount(0);
});

test('QA5-UI-10 phone width dashboard has no horizontal scrolling', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await as(context, token(USERS.priya));
  const page = await context.newPage();
  await page.goto('/dashboard');
  await settle(page);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sw).toBeLessThanOrEqual(390);
  await context.close();
});

test('QA5-UI-11 a stale admin tab cannot keep using a revoked permission', async ({ page, context }) => {
  // rahul gets view_inventory revoked while his inventory page is open; the next action is refused by the API.
  const admin = token(USERS.admin);
  const perms = (await api('GET', `/admin/users/${USERS.rahul.id}/permissions`, admin)).data;
  const effective: string[] = (perms?.direct_permissions || []).map((p: any) => p.permission_id);
  const all = (await api('GET', '/admin/permissions', admin)).data as any[];
  const viewInv = all.find((p) => p.name === 'view_inventory').id;
  test.skip(!effective.length, 'permission listing shape not recognised; covered by API test QA5-A-12');
  const tok = token(USERS.rahul);
  await as(context, tok);
  await page.goto('/inventory');
  await settle(page);
  await api('PUT', `/admin/users/${USERS.rahul.id}/permissions`, admin, { permission_ids: effective.filter((id) => id !== viewInv) });
  const r = await api('GET', '/inventory', tok);
  expect(r.status).toBe(403);
  await api('PUT', `/admin/users/${USERS.rahul.id}/permissions`, admin, { permission_ids: effective });
});

// ─── UI standardisation regression checks (2026-10-13) ───────────────────────────────

test('QA5-UI-12 member files, edits and deletes a leave request through the shared dialogs', async ({ page, context }) => {
  const tok = token(USERS.rahul);
  await as(context, tok);
  await page.goto('/leaves');
  await settle(page);
  await page.getByRole('button', { name: 'New Request' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByRole('heading', { name: 'New leave request' })).toBeVisible();
  await dlg.getByLabel('From *').fill('2031-03-02');
  await dlg.getByLabel('To *').fill('2031-03-03');
  await dlg.getByLabel('Reason *').fill('QA5 UI leave');
  await dlg.getByRole('button', { name: 'Submit request' }).click();
  await expect(dlg).toHaveCount(0);
  const row = page.getByRole('row', { name: /Mar 2, 2031/ });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByLabel('Reason *').fill('QA5 UI leave edited');
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('row', { name: /QA5 UI leave edited/ })).toBeVisible();
  await page.getByRole('row', { name: /Mar 2, 2031/ }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Mar 2, 2031/ })).toHaveCount(0);
  const left = await api('GET', '/leave-requests', tok);
  expect((left.data || []).some((l: any) => String(l.from_date).startsWith('2031-03-0'))).toBe(false);
});

test('QA5-UI-13 Escape closes a dialog and the page stays usable', async ({ page, context }) => {
  await as(context, token(USERS.priya));
  await page.goto('/purchases');
  await settle(page);
  await page.getByRole('button', { name: 'New Purchase Request' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Purchase Requests' })).toBeVisible();
});

test('QA5-UI-14 member raises a purchase request; admin rejects it from the queue with a reason', async ({ page, context, browser }) => {
  const item = `QA5 UI tubes ${Date.now()}`;
  await as(context, token(USERS.priya));
  await page.goto('/purchases');
  await settle(page);
  await page.getByRole('button', { name: 'New Purchase Request' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Product name *').fill(item);
  await dlg.getByLabel('Estimated cost (₹) *').fill('1200');
  await dlg.getByLabel('Purpose *').fill('QA5 UI check');
  await dlg.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByRole('row', { name: new RegExp(item) })).toBeVisible();

  const admin = await browser.newContext();
  await as(admin, token(USERS.admin));
  const ap = await admin.newPage();
  await ap.goto('/admin/procurement');
  await settle(ap);
  const row = ap.getByRole('row', { name: new RegExp(item) });
  await row.getByRole('button', { name: 'Reject' }).click();
  await ap.getByRole('dialog').getByLabel('Reason *').fill('QA5 not needed');
  await ap.getByRole('dialog').getByRole('button', { name: 'Reject request' }).click();
  await expect(ap.getByRole('row', { name: new RegExp(`${item}.*Rejected: QA5 not needed`) })).toBeVisible();
  await admin.close();
});

test('QA5-UI-15 the downloadable user-import template holds only fictional sample people', async ({ page, context }) => {
  await as(context, token(USERS.admin));
  await page.goto('/admin/users');
  await settle(page);
  await page.getByRole('button', { name: /Bulk Import/ }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTitle('Download template as CSV').click()]);
  const csv = await (await import('fs')).promises.readFile((await download.path())!, 'utf8');
  expect(csv).toContain('Full Name');
  const emails = csv.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g) || [];
  expect(emails.length).toBeGreaterThan(0);
  for (const e of emails) expect(e.endsWith('@demo.sclab.local')).toBe(true);
});
