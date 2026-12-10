/**
 * AI connector (MCP) check against a running server: leave rule, emails, roles, forms and purchase files,
 * exercised through the real /mcp endpoint as a member and an admin.
 * Needs the server running and the e2e/seed-local.sql people loaded. Removes everything it creates.
 *   API_BASE_URL=http://localhost:3001 npm run test:mcp
 */
import jwt from 'jsonwebtoken';
import { query, pool } from '../config/database.js';

const BASE = (process.env.API_BASE_URL || 'http://localhost:3001').replace(/\/api\/?$/, '');
const SECRET = process.env.JWT_SECRET!;
const PRIYA = { id: 'd0000000-0000-4000-8000-000000000101', email: 'priya@demo.sclab.local' };
const ASHA = { id: 'd0000000-0000-4000-8000-000000000100', email: 'asha@demo.sclab.local' };
const TAG = 'mcp connector check';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ` — ${detail.slice(0, 200)}` : ''}`);
};
const appToken = (u: { id: string; email: string }) => jwt.sign({ userId: u.id, email: u.email }, SECRET, { expiresIn: '10m' });

async function rest(u: typeof PRIYA, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { Authorization: `Bearer ${appToken(u)}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

let rpcId = 0;
async function connect(u: typeof PRIYA) {
  const { token } = await rest(u, 'POST', '/api/mcp/tokens', { name: TAG });
  if (!token) throw new Error('could not get a connector token');
  const headers = (sid?: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid } : {}),
  });
  const send = async (payload: any, sid?: string) => {
    const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: headers(sid), body: JSON.stringify(payload) });
    const text = await r.text();
    const line = text.split('\n').find((l) => l.startsWith('data:'));
    return { sid: r.headers.get('mcp-session-id') || sid, body: text ? JSON.parse(line ? line.slice(5) : text) : null };
  };
  const init = await send({ jsonrpc: '2.0', id: ++rpcId, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, init.sid);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { body } = await send({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }, init.sid);
    const res = body.result || body.error;
    return { error: !!(res?.isError || body.error), text: String(res?.content?.[0]?.text ?? JSON.stringify(res)) };
  };
}

const dayIST = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const queued = async (type: string, since: Date) => (await query('SELECT count(*)::int AS n FROM email_log WHERE type = $1 AND created_at >= $2', [type, since])).rows[0].n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const t0 = new Date();
  const priya = await connect(PRIYA);
  const asha = await connect(ASHA);
  const formIds: string[] = [];

  try {
    // Leave rule and admin emails
    const today = await priya('apply_for_leave', { leave_type: 'casual', from_date: dayIST(0), to_date: dayIST(0), reason: TAG });
    check('casual leave for today is refused', today.error && /one day before/i.test(today.text), today.text);
    check('casual leave 10 days ahead is accepted', !(await priya('apply_for_leave', { leave_type: 'casual', from_date: dayIST(10), to_date: dayIST(10), reason: TAG })).error);
    check('medical leave for today is accepted', !(await priya('apply_for_leave', { leave_type: 'medical', from_date: dayIST(0), to_date: dayIST(0), reason: TAG })).error);
    const pr = await priya('create_purchase_request', { item_name: 'Connector check pipettes', category: 'Consumables', quantity: 2, estimated_cost: 1500, purpose: TAG, submit: true });
    const prId = pr.error ? null : JSON.parse(pr.text).id;
    check('purchase request submitted', !!prId, pr.text);
    await wait(1500);
    check('admins emailed about the new leave', (await queued('leave_new', t0)) > 0);
    check('admins emailed about the new purchase request', (await queued('purchase_new', t0)) > 0);
    if (prId) {
      const files = await priya('list_purchase_request_files', { purchase_request_id: prId });
      check('purchase request files can be listed', !files.error && files.text.trim().startsWith('['), files.text);
    }

    // Roles
    const members = await asha('list_lab_members');
    check('members list shows roles', /"user_role": "(admin|user)"/.test(members.text), members.text);
    check('super admin role never shown', !/super_?admin/i.test(members.text.replace(/"full_name": "[^"]*"/g, '')));
    check('member can see who is admin', /"user_role": "admin"/.test((await priya('list_lab_members', { search: 'asha' })).text));

    // Forms: one to fill, one to skip
    const mk = async (title: string) => {
      const r = await rest(ASHA, 'POST', '/api/forms/admin', {
        title, audience: { userIds: [PRIYA.id] },
        questions: [
          { type: 'short_text', title: 'Your lab bench number', required: true },
          { type: 'multiple_choice', title: 'Preferred slot', required: true, options: ['Morning', 'Evening'] },
          { type: 'checkboxes', title: 'Instruments you use', required: false, options: ['PCR', 'Microscope', 'Centrifuge'] },
        ],
      });
      formIds.push(r.id);
      return r.id as string;
    };
    const fillId = await mk(`${TAG} A`);
    const skipId = await mk(`${TAG} B`);

    const mine = await priya('list_my_forms');
    check('member sees both forms to fill', mine.text.includes(fillId) && mine.text.includes(skipId) && /"status": "to_fill"/.test(mine.text), mine.text);
    const form = JSON.parse((await priya('get_form', { form_id: fillId })).text);
    const [q1, q2, q3] = form.form.questions;
    check('form questions are readable', form.form.questions.length === 3 && q2.options.includes('Morning'));

    const bad = await priya('fill_form', { form_id: fillId, answers: { [q1.id]: 'B-12', [q2.id]: 'Night' } });
    check('a wrong option is refused with the reason', bad.error && bad.text.includes(q2.id), bad.text);
    const good = await priya('fill_form', { form_id: fillId, answers: { [q1.id]: 'B-12', [q2.id]: 'Morning', [q3.id]: ['PCR', 'Centrifuge'] } });
    check('valid answers are submitted', !good.error, good.text);
    check('a form cannot be filled twice', (await priya('fill_form', { form_id: fillId, answers: { [q1.id]: 'B-13', [q2.id]: 'Evening' } })).error);

    check('a skip without a real reason is refused', (await priya('skip_form', { form_id: skipId, reason: 'no' })).error);
    check('a form can be skipped with a reason', !(await priya('skip_form', { form_id: skipId, reason: 'On field work this week' })).error);

    const after = JSON.parse((await priya('list_my_forms')).text);
    const st = (id: string) => after.find((f: any) => f.id === id)?.status;
    check('statuses show filled and skipped', st(fillId) === 'filled' && st(skipId) === 'skipped', JSON.stringify(after));
    const answers = (await rest(ASHA, 'GET', `/api/forms/admin/${fillId}/responses`));
    check('admin sees the answers in Responses', JSON.stringify(answers).includes('B-12'));

    check('admins cannot see someone else\'s form through the member tool', (await asha('get_form', { form_id: fillId })).error);
  } finally {
    for (const id of formIds) if (id) await rest(ASHA, 'DELETE', `/api/forms/admin/${id}`);
    await query('DELETE FROM leave_requests WHERE reason = $1', [TAG]);
    await query('DELETE FROM purchase_requests WHERE purpose = $1', [TAG]);
    await query('DELETE FROM mcp_grants WHERE name = $1', [TAG]); // the two test connector tokens
    await query(`DELETE FROM email_log WHERE created_at >= $1 AND (subject ILIKE '%connector check%' OR body ILIKE '%${TAG}%')`, [t0]).catch(() => {});
  }

  console.log(`\nMCP connector: ${passed}/${passed + failed} passed`);
  await pool.end();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
