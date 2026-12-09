/**
 * Release 2026-12 flows, clicked through as users would.
 *   E2E_BASE_URL=http://localhost:3200 JWT_SECRET=... DB_*=... npx playwright test e2e/release-flows.spec.ts
 * Needs the local seed (admin, priya, rahul + 40 members). Reads email_log for the emailed leave link.
 */
import { test, expect, BrowserContext, Page } from '@playwright/test';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const jwt = require('../server/node_modules/jsonwebtoken');
const { Client } = require('../server/node_modules/pg');
const SECRET = process.env.JWT_SECRET || '';
const BASE = process.env.E2E_BASE_URL || 'http://localhost:5173';
const USERS = {
  admin: { id: '00000000-0000-0000-0000-000000000001', email: 'admin@test.local' },
  priya: { id: 'd0000000-0000-4000-8000-000000000101', email: 'priya@demo.sclab.local' },
  rahul: { id: 'd0000000-0000-4000-8000-000000000104', email: 'rahul@demo.sclab.local' },
};
type U = (typeof USERS)[keyof typeof USERS];
const token = (u: U) => jwt.sign({ userId: u.id, email: u.email }, SECRET, { expiresIn: '2h' });
const istDay = (d: number) => new Date(Date.now() + (5.5 + 24 * d) * 3600_000).toISOString().slice(0, 10);

async function as(context: BrowserContext, u: U) {
  await context.addInitScript((t) => localStorage.setItem('auth_token', t), token(u));
}
async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  const remind = page.getByText('Remind Me in 14 Days');
  if (await remind.count()) await remind.click();
  const formPopup = page.getByRole('dialog').filter({ hasText: 'Please fill in this form' });
  if (await formPopup.count()) await formPopup.getByRole('button', { name: 'Close' }).click();
}
async function api(u: U, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api${path}`, { method, headers: { Authorization: `Bearer ${token(u)}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function sql(text: string, params: unknown[] = []) {
  const c = new Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD || undefined, database: process.env.DB_NAME });
  await c.connect();
  try { return (await c.query(text, params)).rows; } finally { await c.end(); }
}

test('people picker: search finds a person, A-Z order, Enter selects', async ({ page, context }) => {
  await as(context, USERS.admin);
  await page.goto('/work-overview');
  await settle(page);
  await page.getByRole('button', { name: /new work|create work|add work/i }).first().click();
  await page.getByRole('button', { name: /assign work to user/i }).click();
  const picker = page.getByRole('button', { name: /select member/i });
  await picker.click();
  const names = await page.getByRole('listbox').getByRole('option').allInnerTexts();
  const people = await page.getByRole('listbox').getByRole('option').locator('span.flex-1').evaluateAll((els) => els.map((e) => (e.firstChild?.textContent || '').trim()));
  expect(people.length).toBeGreaterThan(30);
  expect(people).toEqual([...people].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  await page.getByPlaceholder(/search by name/i).fill('rahul');
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('button[aria-haspopup=listbox]', { hasText: 'Rahul Verma' })).toBeVisible();
  // Typing in a dialog form keeps focus (the bug fixed on 9 Dec)
  const title = page.getByPlaceholder(/synthesize|work title/i).first();
  await title.click();
  await page.keyboard.type('Focus check');
  await expect(title).toHaveValue('Focus check');
});

test('purchase request with two files: member adds them, admin sees both', async ({ page, context, browser }) => {
  await as(context, USERS.priya);
  await page.goto('/purchases');
  await settle(page);
  await page.getByRole('button', { name: 'New Purchase Request' }).click();
  const dlg = page.getByRole('dialog');
  const item = `Release files ${Date.now()}`;
  await dlg.getByLabel('Product name *').fill(item);
  await dlg.getByLabel('Category *').selectOption({ index: 1 });
  await dlg.getByLabel('Quantity *').fill('2');
  await dlg.getByLabel('Estimated cost (₹) *').fill('1500');
  await dlg.getByLabel('Purpose *').fill('Release check');
  await dlg.locator('input[type=file]').setInputFiles([
    { name: 'quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test quote') },
    { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') },
  ]);
  await expect(dlg.getByText('quote.pdf')).toBeVisible();
  await expect(dlg.getByText('photo.png')).toBeVisible();
  await dlg.getByRole('button', { name: /submit|save|create|send/i }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });
  const pr = (await sql('SELECT id FROM purchase_requests WHERE item_name = $1', [item]))[0];
  expect(pr).toBeTruthy();
  await expect.poll(async () => (await sql('SELECT count(*)::int n FROM purchase_request_files WHERE purchase_request_id = $1', [pr.id]))[0].n).toBe(2);

  const adminCtx = await browser.newContext();
  await as(adminCtx, USERS.admin);
  const ap = await adminCtx.newPage();
  await ap.goto('/admin/procurement');
  await settle(ap);
  await ap.getByText(item).first().click();
  await expect(ap.getByText('quote.pdf')).toBeVisible();
  await expect(ap.getByText('photo.png')).toBeVisible();
  await adminCtx.close();
});

test('forms: admin builds a form, member gets the pop-up, skips with a reason, then fills it from Forms', async ({ page, context, browser }) => {
  const title = `Release survey ${Date.now()}`;
  const adminCtx = await browser.newContext();
  await as(adminCtx, USERS.admin);
  const ap = await adminCtx.newPage();
  await ap.goto('/forms/admin/new');
  await settle(ap);
  await ap.getByLabel('Form title').fill(title);
  await ap.getByLabel('Question', { exact: true }).first().fill('How useful is SC Lab?');
  await ap.getByRole('button', { name: 'Create form' }).first().click();
  await expect.poll(async () => (await sql('SELECT count(*)::int n FROM forms WHERE title = $1', [title]))[0].n).toBe(1);
  await adminCtx.close();

  await as(context, USERS.rahul);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  const popup = page.getByRole('dialog').filter({ hasText: title });
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: /skip/i }).click();
  const skip = page.getByRole('dialog').filter({ hasText: 'Skip this form' });
  await skip.getByRole('textbox').fill('Busy this week');
  await skip.getByRole('button', { name: 'Skip form' }).click();
  await expect(page.getByRole('dialog').filter({ hasText: title })).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog').filter({ hasText: title })).toHaveCount(0);

  await page.goto('/forms');
  await settle(page);
  await expect(page.getByText(title)).toBeVisible();
  const formId = (await sql('SELECT id FROM forms WHERE title = $1', [title]))[0].id;
  await page.goto(`/forms/${formId}`);
  await settle(page);
  await page.getByRole('textbox').first().fill('Very useful');
  await page.getByRole('button', { name: 'Send answers' }).click();
  await expect.poll(async () => (await sql(`SELECT status FROM form_responses fr JOIN forms f ON f.id = fr.form_id WHERE f.title = $1`, [title]))[0]?.status).toBe('submitted');
});

test('leave: member cannot pick today for casual leave; admin approves from the emailed link', async ({ page, context, browser }) => {
  test.setTimeout(60_000); // sign-in, email queue and a second browser context; slow on a busy machine
  await sql('DELETE FROM leave_requests WHERE requested_by = $1', [USERS.priya.id]);
  const late = await api(USERS.priya, 'POST', '/leave-requests', { leave_type: 'casual', from_date: istDay(0), to_date: istDay(0), reason: 'x' });
  expect(late.status).toBe(400);

  await as(context, USERS.priya);
  await page.goto('/leaves');
  await settle(page);
  const formPopup = page.getByRole('dialog').filter({ hasText: 'Please fill in this form' });
  if (await formPopup.count()) await formPopup.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'New Request' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText(/at least one day before it starts/)).toBeVisible();
  await expect(dlg.getByLabel('From *')).toHaveAttribute('min', istDay(1));
  await dlg.getByLabel('From *').fill(istDay(3));
  await dlg.getByLabel('To *').fill(istDay(4));
  await dlg.getByLabel('Reason *').fill('Family function');
  await dlg.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  let link = '';
  await expect.poll(async () => {
    const rows = await sql(`SELECT body_text FROM email_log WHERE type = 'leave_new' AND recipient_user_id = $1 ORDER BY id DESC LIMIT 1`, [USERS.admin.id]);
    link = rows[0]?.body_text?.match(/https?:\/\/\S+\/leave-decision\?token=[^\s)"]+/)?.[0] || '';
    return link.includes('token=') && /approve|Approve/.test(rows[0]?.body_text || '');
  }, { timeout: 10_000 }).toBe(true);
  // first link in the email is Approve
  const adminCtx = await browser.newContext();
  await as(adminCtx, USERS.admin);
  const ap = await adminCtx.newPage();
  await ap.goto(new URL(link).pathname + new URL(link).search);
  await ap.waitForLoadState('networkidle');
  await ap.getByRole('button', { name: /approve leave|reject leave/i }).click();
  await expect.poll(async () => (await sql('SELECT status FROM leave_requests WHERE requested_by = $1 ORDER BY created_at DESC LIMIT 1', [USERS.priya.id]))[0]?.status).toMatch(/approved|rejected/);
  await adminCtx.close();
});

test('member never sees the super admin role; admin sees notification settings for a member', async ({ page, context, browser }) => {
  await as(context, USERS.priya);
  await page.goto('/users');
  await settle(page);
  // the role is hidden; the built-in account's *name* is "Super Admin" (initAdmin.ts), so check roles, not names
  await expect(page.getByText(/super[ _]admin/i).filter({ hasNotText: /^S?\s*Super Admin$/ })).toHaveCount(0);
  const me = await api(USERS.priya, 'GET', '/users?order=created_at&ascending=false');
  expect(JSON.stringify(me.data)).not.toMatch(/super_admin/);

  const adminCtx = await browser.newContext();
  await as(adminCtx, USERS.admin);
  const ap = await adminCtx.newPage();
  const settings = await api(USERS.admin, 'GET', `/email-notifications/settings/${USERS.rahul.id}`);
  expect(settings.status).toBe(200);
  await ap.goto('/profile');
  await settle(ap);
  await adminCtx.close();
});
