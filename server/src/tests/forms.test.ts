// SC Lab Forms: permissions, audience, one response per person, validation, skip, closed forms, CSV, file limits.
// Runs the forms router in-process against the database in DB_NAME: `npx tsx src/tests/forms.test.ts`.
import express from 'express';
import jwt from 'jsonwebtoken';
import { AddressInfo } from 'net';
import { query, pool } from '../config/database.js';
import { ensureFormsSchema } from '../scripts/ensureFormsSchema.js';
import formRoutes from '../routes/forms.js';
import { getFormPrompt, validateAnswers, csvCell } from '../services/formService.js';

const JWT_SECRET = process.env.JWT_SECRET || 'sc-lab-jwt-secret-change-in-production';
let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { passed++; console.log(`✅ [PASS] ${name}`); }
  else { failed++; console.log(`❌ [FAIL] ${name}`, detail ?? ''); }
}

const TAG = 'formstest';
async function makeUser(key: string, userRole: string, roleId: string | null) {
  const email = `${TAG}.${key}@example.test`;
  const u = await query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [email]);
  await query(`INSERT INTO user_profiles (id, full_name, email, user_role, role_id, is_active) VALUES ($1, $2, $3, $4, $5, true)`,
    [u.rows[0].id, `Forms ${key}`, email, userRole, roleId]);
  return { id: u.rows[0].id as string, token: jwt.sign({ userId: u.rows[0].id, email }, JWT_SECRET, { expiresIn: '1h' }) };
}

async function cleanup() {
  await query(`DELETE FROM forms WHERE title LIKE 'FT %'`);
  await query(`DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE email LIKE '${TAG}.%')`);
  await query(`DELETE FROM users WHERE email LIKE '${TAG}.%'`);
  await query(`DELETE FROM roles WHERE name = '${TAG}_role'`);
}

async function run() {
  await ensureFormsSchema();
  await cleanup();

  const app = express();
  app.use(express.json());
  app.use('/api/forms', formRoutes);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/forms`;
  const call = async (token: string, method: string, p: string, body?: any) => {
    const isForm = body instanceof FormData;
    const r = await fetch(base + p, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* csv */ }
    return { status: r.status, json, text };
  };

  try {
    const role = await query(`INSERT INTO roles (name) VALUES ('${TAG}_role') RETURNING id`);
    const roleId = role.rows[0].id;
    const admin = await makeUser('admin', 'admin', null);
    const superAdmin = await makeUser('super', 'super_admin', roleId);
    const a = await makeUser('a', 'user', null);
    const b = await makeUser('b', 'user', roleId);
    const outsider = await makeUser('c', 'user', null);

    console.log('\n--- Building is admin-only ---');
    const formBody = {
      title: 'FT Lab survey',
      description: 'Test form',
      audience: { all: false, roleIds: [roleId], userIds: [a.id, superAdmin.id] },
      questions: [
        { type: 'short_text', title: 'Name of your project', required: true },
        { type: 'multiple_choice', title: 'Favourite day', required: true, options: ['Mon', 'Tue'] },
        { type: 'checkboxes', title: 'Tools used', options: ['SEM', 'XRD', 'AFM'] },
        { type: 'linear_scale', title: 'Rate the lab', required: true, settings: { min: 1, max: 5 } },
        { type: 'number', title: 'Hours per week' },
        { type: 'date', title: 'Start date' },
        { type: 'file', title: 'Report' },
      ],
    };
    const memberCreate = await call(a.token, 'POST', '/admin', formBody);
    check('member cannot create a form (403)', memberCreate.status === 403, memberCreate);
    const memberList = await call(a.token, 'GET', '/admin/list');
    check('member cannot list all forms (403)', memberList.status === 403);
    const created = await call(admin.token, 'POST', '/admin', formBody);
    check('admin creates a form', created.status === 201 && !!created.json?.id, created);
    const formId = created.json.id;
    const badScale = await call(admin.token, 'POST', '/admin', { ...formBody, questions: [{ type: 'linear_scale', title: 'x', settings: { min: 1, max: 20 } }] });
    check('scale beyond 10 rejected', badScale.status === 400);

    console.log('\n--- Audience ---');
    check('super admin never prompted, even when picked by name and role', (await getFormPrompt(superAdmin.id)) === null);
    const superMine = await call(superAdmin.token, 'GET', '/mine');
    check('super admin sees no form to fill', superMine.json.length === 0, superMine.json);
    check('member picked by name is prompted', (await getFormPrompt(a.id))?.id === formId);
    check('member picked by role is prompted', (await getFormPrompt(b.id))?.id === formId);
    check('member outside audience is not prompted', (await getFormPrompt(outsider.id)) === null);
    const outsiderGet = await call(outsider.token, 'GET', `/${formId}`);
    check('outsider cannot open the form (404)', outsiderGet.status === 404);
    const outsiderPost = await call(outsider.token, 'POST', `/${formId}/skip`, { reason: 'not mine' });
    check('outsider cannot skip the form (404)', outsiderPost.status === 404);
    const mineA = await call(a.token, 'GET', '/mine');
    check('member lists the form as to fill', mineA.json.length === 1 && mineA.json[0].status === 'to_fill', mineA.json);

    const qs = (await call(a.token, 'GET', `/${formId}`)).json.form.questions;
    const qid = (t: string) => qs.find((q: any) => q.type === t).id;

    console.log('\n--- Required validation per type ---');
    const fd = (answers: any, file?: { name: string; type: string; size: number }) => {
      const f = new FormData();
      f.append('answers', JSON.stringify(answers));
      if (file) f.append(`file_${qid('file')}`, new Blob([new Uint8Array(file.size)], { type: file.type }), file.name);
      return f;
    };
    const missing = await call(a.token, 'POST', `/${formId}/respond`, fd({}));
    check('missing required answers rejected with per-question errors',
      missing.status === 400 && !!missing.json.fieldErrors?.[qid('short_text')] && !!missing.json.fieldErrors?.[qid('multiple_choice')] && !!missing.json.fieldErrors?.[qid('linear_scale')],
      missing.json);
    const good = { [qid('short_text')]: 'Nano grid', [qid('multiple_choice')]: 'Tue', [qid('checkboxes')]: ['SEM', 'AFM'], [qid('linear_scale')]: 4, [qid('number')]: '12', [qid('date')]: '2026-01-05' };
    const badChoice = await call(a.token, 'POST', `/${formId}/respond`, fd({ ...good, [qid('multiple_choice')]: 'Sun' }));
    check('choice outside options rejected', badChoice.status === 400 && !!badChoice.json.fieldErrors?.[qid('multiple_choice')]);
    const badScaleAns = await call(a.token, 'POST', `/${formId}/respond`, fd({ ...good, [qid('linear_scale')]: 9 }));
    check('scale answer out of range rejected', badScaleAns.status === 400 && !!badScaleAns.json.fieldErrors?.[qid('linear_scale')]);
    const v = validateAnswers(
      [{ id: 'f', type: 'file', title: 'f', required: true, options: [], settings: {} },
       { id: 'n', type: 'number', title: 'n', required: true, options: [], settings: {} },
       { id: 't', type: 'time', title: 't', required: false, options: [], settings: {} },
       { id: 'c', type: 'checkboxes', title: 'c', required: true, options: ['x'], settings: {} }],
      { n: 'abc', t: '25:00', c: [] }, new Set());
    check('file, number, time and checkbox rules', !!v.errors.f && !!v.errors.n && !!v.errors.t && !!v.errors.c, v.errors);

    console.log('\n--- File question limits ---');
    const exe = await call(a.token, 'POST', `/${formId}/respond`, fd(good, { name: 'virus.exe', type: 'application/octet-stream', size: 10 }));
    check('disallowed file type rejected', exe.status === 400, exe.json);
    const big = await call(a.token, 'POST', `/${formId}/respond`, fd(good, { name: 'big.pdf', type: 'application/pdf', size: 10 * 1024 * 1024 + 1 }));
    check('file over 10 MB rejected', big.status === 400 && /10 MB/.test(big.json?.error), big.json);

    console.log('\n--- One response per person ---');
    const ok = await call(a.token, 'POST', `/${formId}/respond`, fd(good, { name: 'report.pdf', type: 'application/pdf', size: 100 }));
    check('valid response with a PDF accepted', ok.status === 201, ok.json);
    const again = await call(a.token, 'POST', `/${formId}/respond`, fd(good));
    check('second response refused (409)', again.status === 409);
    const rows = await query('SELECT COUNT(*)::int AS n FROM form_responses WHERE form_id = $1 AND user_id = $2', [formId, a.id]);
    check('exactly one response row stored', rows.rows[0].n === 1);
    const own = await call(a.token, 'GET', `/${formId}`);
    const fileAnswer = own.json.answers[qid('file')];
    check('member reads back own answers', own.json.response?.status === 'submitted' && own.json.answers[qid('short_text')].value === 'Nano grid');
    const dlOwn = await call(a.token, 'GET', `/answers/${fileAnswer.answer_id}/download`);
    const dlOther = await call(b.token, 'GET', `/answers/${fileAnswer.answer_id}/download`);
    const dlAdmin = await call(admin.token, 'GET', `/answers/${fileAnswer.answer_id}/download`);
    check('file downloadable by responder and admin only', dlOwn.status === 200 && dlAdmin.status === 200 && dlOther.status === 404, [dlOwn.status, dlOther.status, dlAdmin.status]);
    const bReadsResponses = await call(b.token, 'GET', `/admin/${formId}/responses`);
    check('member cannot read the response table (403)', bReadsResponses.status === 403);

    console.log('\n--- Skip with reason ---');
    const noReason = await call(b.token, 'POST', `/${formId}/skip`, { reason: '' });
    check('skip without reason refused', noReason.status === 400);
    const skip = await call(b.token, 'POST', `/${formId}/skip`, { reason: 'On field work this week' });
    check('skip with reason accepted', skip.status === 200);
    check('skipped form no longer pops up', (await getFormPrompt(b.id)) === null);
    const mineB = await call(b.token, 'GET', '/mine');
    check('skipped form stays listed as skipped', mineB.json.length === 1 && mineB.json[0].status === 'skipped', mineB.json);
    const fillLater = await call(b.token, 'POST', `/${formId}/respond`, fd({ ...good, [qid('short_text')]: '=HYPERLINK("x")' }));
    check('skipped form can be filled later', fillLater.status === 201, fillLater.json);

    console.log('\n--- Editing a form with answers ---');
    const full = (await call(admin.token, 'GET', `/admin/${formId}`)).json;
    const dropAnswered = await call(admin.token, 'PUT', `/admin/${formId}`, { ...formBody, questions: full.questions.filter((q: any) => q.type !== 'short_text') });
    check('deleting an answered question is blocked (409)', dropAnswered.status === 409, dropAnswered.json);
    const rename = await call(admin.token, 'PUT', `/admin/${formId}`, { ...formBody, questions: full.questions.map((q: any) => q.type === 'short_text' ? { ...q, title: 'Project name' } : q) });
    check('text edits on answered questions allowed', rename.status === 200, rename.json);

    console.log('\n--- Responses, CSV and reminders ---');
    const table = await call(admin.token, 'GET', `/admin/${formId}/responses`);
    const superRow = table.json.rows.find((r: any) => r.user_id === superAdmin.id);
    check('response table lists audience without the super admin', table.json.rows.length === 2 && !superRow, table.json.rows.map((r: any) => r.full_name));
    const csv = await call(admin.token, 'GET', `/admin/${formId}/csv`);
    const lines = csv.text.replace(/^\uFEFF/, '').split('\r\n');
    check('CSV has header with question titles', lines[0].includes('"Project name"') && lines[0].includes('"Rate the lab"'), lines[0]);
    check('CSV row holds answers', lines.some((l) => l.includes('"Forms a"') && l.includes('"Nano grid"') && l.includes('"SEM; AFM"') && l.includes('"report.pdf"')), lines);
    check('CSV neutralises formulas', csv.text.includes(`"'=HYPERLINK(""x"")"`));
    check('csvCell quotes', csvCell('a"b') === '"a""b"');

    const c2 = await call(admin.token, 'POST', '/admin', { ...formBody, title: 'FT Everyone', audience: { all: true, roleIds: [], userIds: [] }, questions: [{ type: 'short_text', title: 'Q', required: true }] });
    const remind = await call(admin.token, 'POST', `/admin/${c2.json.id}/remind`);
    const notes = await query(`SELECT user_id FROM notifications WHERE related_entity_id = $1`, [c2.json.id]);
    const notified = new Set(notes.rows.map((r: any) => r.user_id));
    check('remind notifies non-responders but never the super admin', remind.json.reminded >= 3 && notified.has(outsider.id) && !notified.has(superAdmin.id), remind.json);

    console.log('\n--- Closed and past-deadline forms ---');
    await call(admin.token, 'POST', `/admin/${c2.json.id}/status`, { closed: true });
    const closed = await call(outsider.token, 'POST', `/${c2.json.id}/respond`, fd({}));
    check('closed form rejects responses (409)', closed.status === 409);
    check('closed form does not pop up', (await getFormPrompt(outsider.id)) === null);
    await call(admin.token, 'POST', `/admin/${c2.json.id}/status`, { closed: false });
    await query(`UPDATE forms SET deadline = now() - interval '1 minute' WHERE id = $1`, [c2.json.id]);
    const late = await call(outsider.token, 'POST', `/${c2.json.id}/skip`, { reason: 'too late now' });
    check('past-deadline form rejects responses (409)', late.status === 409);

    const del = await call(admin.token, 'DELETE', `/admin/${formId}`);
    const gone = await query('SELECT COUNT(*)::int AS n FROM form_answers a JOIN form_responses r ON r.id = a.response_id WHERE r.form_id = $1', [formId]);
    check('delete removes form and answers', del.status === 200 && gone.rows[0].n === 0);
  } finally {
    server.close();
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  await pool.end();
  process.exit(failed ? 1 : 0);
}

run().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
