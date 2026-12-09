/**
 * Release smoke sweep: every page, as admin and as a member, at desktop and phone width.
 * Records JS errors, failed API calls (5xx, and 4xx other than expected auth/forbidden), horizontal overflow and blank pages.
 *   E2E_BASE_URL=http://localhost:3200 JWT_SECRET=... npx playwright test e2e/release-smoke.spec.ts
 */
import { test, expect, BrowserContext } from '@playwright/test';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const jwt = require('../server/node_modules/jsonwebtoken');
const SECRET = process.env.JWT_SECRET || '';
const USERS = {
  admin: { id: '00000000-0000-0000-0000-000000000001', email: 'admin@test.local' },
  priya: { id: 'd0000000-0000-4000-8000-000000000101', email: 'priya@demo.sclab.local' },
};
const token = (u: { id: string; email: string }) => jwt.sign({ userId: u.id, email: u.email }, SECRET, { expiresIn: '2h' });

const MEMBER_PAGES = ['/dashboard', '/profile', '/users', '/work-overview', '/my-projects', '/repository', '/inventory',
  '/facilities', '/purchases', '/leaves', '/notifications', '/forms'];
const ADMIN_PAGES = [...MEMBER_PAGES, '/admin/users', '/admin/work-overview', '/admin/procurement', '/admin/leaves',
  '/admin/inventory', '/admin/repository', '/admin/reports', '/admin/settings', '/projects', '/project-progress',
  '/forms/admin', '/forms/admin/new'];

async function as(context: BrowserContext, tok: string) {
  await context.addInitScript((t) => localStorage.setItem('auth_token', t), tok);
}

for (const [who, pages] of [['admin', ADMIN_PAGES], ['priya', MEMBER_PAGES]] as const) {
  for (const width of [1280, 375]) {
    test(`smoke: ${who} at ${width}px`, async ({ browser }) => {
      test.setTimeout(180_000);
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      await as(context, token(USERS[who]));
      const page = await context.newPage();
      const problems: string[] = [];
      let current = '';
      page.on('pageerror', (e) => problems.push(`${current} JS error: ${e.message.slice(0, 160)}`));
      page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_CONNECTION|Failed to load resource/.test(m.text())) problems.push(`${current} console: ${m.text().slice(0, 160)}`); });
      page.on('response', (r) => {
        const u = new URL(r.url());
        if (u.pathname.startsWith('/api/') && (r.status() >= 500 || (r.status() >= 400 && ![401, 403].includes(r.status()))))
          problems.push(`${current} ${r.request().method()} ${u.pathname} -> ${r.status()}`);
      });
      for (const path of pages) {
        current = path;
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        const remind = page.getByText('Remind Me in 14 Days');
        if (await remind.count()) await remind.click();
        const info = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          text: document.body.innerText.trim().length,
          url: location.pathname,
        }));
        if (info.overflow > 2) problems.push(`${path} overflows sideways by ${info.overflow}px`);
        if (info.text < 40) problems.push(`${path} looks blank (${info.text} chars)`);
        // intended: admins use /inventory for both, and /work-overview opens the admin version
        const intended: Record<string, string> = { '/admin/inventory': '/inventory', '/work-overview': '/admin/work-overview' };
        if (who === 'admin' && info.url !== path && intended[path] !== info.url && !path.startsWith('/forms/admin/new')) problems.push(`${path} redirected to ${info.url}`);
        await page.screenshot({ path: `test-results/smoke/${who}-${width}${path.replace(/\//g, '_')}.png`, fullPage: false });
      }
      console.log(`\n=== ${who} @${width}px: ${problems.length} problem(s)\n` + problems.join('\n'));
      await context.close();
      expect.soft(problems).toEqual([]);
    });
  }
}
