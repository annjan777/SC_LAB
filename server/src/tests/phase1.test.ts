/**
 * Phase 1 checks (needs the API running; PORT picks it, default 3001):
 *  A. super admins appear as "admin" to every viewer who is not a super admin, permissions unchanged
 *  B. in-app repository access rules per role (list, upload, download, url, edit, delete, sharing)
 * Seeds its own users (@phase1.test) and removes their documents at the end.
 */
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { query, pool } from '../config/database.js';
import { maskSuperAdminRoles } from '../utils/superAdminMask.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-production';
const BASE = `http://localhost:${process.env.PORT || 3001}`;
let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed++; console.log(`✅ [PASS] ${name}`); } else { failed++; console.log(`❌ [FAIL] ${name} ${detail}`); }
}

async function roleId(name: string, copyFrom?: string, perms: string[] = []): Promise<string> {
  const found = await query('SELECT id FROM roles WHERE name = $1', [name]);
  if (found.rows.length) return found.rows[0].id;
  const r = await query('INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id', [name, 'phase1 test role']);
  const id = r.rows[0].id;
  if (copyFrom) {
    await query(`INSERT INTO role_permissions (role_id, permission_id)
                 SELECT $1, rp.permission_id FROM role_permissions rp JOIN roles src ON src.id = rp.role_id WHERE src.name = $2`, [id, copyFrom]);
  }
  if (perms.length) {
    await query(`INSERT INTO role_permissions (role_id, permission_id) SELECT $1, id FROM permissions WHERE name = ANY($2) ON CONFLICT DO NOTHING`, [id, perms]);
  }
  return id;
}

async function seedUser(key: string, tier: string, rid: string) {
  const email = `${key}@phase1.test`;
  let id = (await query('SELECT id FROM users WHERE email = $1', [email])).rows[0]?.id;
  if (!id) id = (await query("INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id", [email])).rows[0].id;
  await query(
    `INSERT INTO user_profiles (id, full_name, email, user_role, role_id, is_active) VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (id) DO UPDATE SET user_role = EXCLUDED.user_role, role_id = EXCLUDED.role_id, is_active = true`,
    [id, `Phase1 ${key}`, email, tier, rid]
  );
  return { id, email, token: jwt.sign({ userId: id, email }, JWT_SECRET, { expiresIn: '1h' }) };
}

type U = Awaited<ReturnType<typeof seedUser>>;
async function api(u: U | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = u ? { Authorization: `Bearer ${u.token}` } : {};
  let payload: any;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* binary or empty */ }
  return { status: res.status, json, text, headers: res.headers };
}

function upload(u: U, fields: Record<string, string>, file?: { name: string; content: string | Uint8Array<ArrayBuffer>; type?: string }, path = '/api/repository/upload') {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (file) fd.append('file', new Blob([file.content], { type: file.type || 'application/octet-stream' }), file.name);
  return api(u, 'POST', path, fd);
}

function unitTests() {
  const row = { id: 1, user_role: 'super_admin', nested: [{ uploader_role: 'Super Admin', name: 'super_admin' }], other: 'super_admin' };
  const masked = maskSuperAdminRoles(row);
  check('mask: user_role and nested *_role become admin', masked.user_role === 'admin' && masked.nested[0].uploader_role === 'admin');
  check('mask: keys without "role" are left alone', masked.nested[0].name === 'super_admin' && masked.other === 'super_admin');
  check('mask: input is not mutated', row.user_role === 'super_admin' && row.nested[0].uploader_role === 'Super Admin');
  const names = maskSuperAdminRoles({ role_names: ['student', 'super_admin'] });
  check('mask: role name lists are masked too', names.role_names.join() === 'student,admin');
  const plain = [{ user_role: 'admin' }];
  check('mask: unchanged values keep identity (no copies)', maskSuperAdminRoles(plain) === plain);
}

async function main() {
  unitTests();

  const adminRole = await roleId('admin');
  const userRole = await roleId('user');
  const superRole = await roleId('super_admin', 'admin');
  const labRole = await roleId('phase1_lab_manager', undefined, ['view_repository', 'edit_repository_all', 'delete_repository_all', 'share_repository_documents']);
  const sa = await seedUser('superadmin', 'super_admin', superRole);
  const ad = await seedUser('admin', 'admin', adminRole);
  const lm = await seedUser('labmanager', 'lab_manager', labRole);
  const rs = await seedUser('researcher', 'researcher', userRole);
  const st = await seedUser('student', 'student', userRole);

  // ---------------- A. super admin masking ----------------
  for (const [label, viewer] of [['admin', ad], ['researcher', rs], ['lab_manager', lm]] as const) {
    const list = await api(viewer, 'GET', '/api/users');
    const inList = list.json?.find((u: any) => u.id === sa.id);
    check(`A: ${label} sees super admin as admin in /api/users`, inList?.user_role === 'admin', JSON.stringify(inList?.user_role));
    check(`A: no super_admin anywhere in /api/users for ${label}`, !/super_admin/i.test(list.text));
    const one = await api(viewer, 'GET', `/api/users/${sa.id}`);
    check(`A: ${label} sees super admin as admin in /api/users/:id`, one.json?.user_role === 'admin');
  }
  const saList = await api(sa, 'GET', '/api/users');
  check('A: super admin sees the real super_admin role', saList.json?.find((u: any) => u.id === sa.id)?.user_role === 'super_admin');
  const me = await api(sa, 'GET', '/api/auth/me');
  check('A: super admin /api/auth/me keeps real role', JSON.stringify(me.json).includes('"super_admin"'), me.text.slice(0, 200));

  const adminRoles = await api(ad, 'GET', '/api/admin/roles');
  check('A: admin role picker (/api/admin/roles) hides super_admin', Array.isArray(adminRoles.json) && !adminRoles.json.some((r: any) => r.name === 'super_admin'));
  const settingsRoles = await api(ad, 'GET', '/api/settings/roles');
  check('A: /api/settings/roles hides super_admin from admin', Array.isArray(settingsRoles.json) && !settingsRoles.json.some((r: any) => r.name === 'super_admin'));
  const saRoles = await api(sa, 'GET', '/api/admin/roles');
  check('A: super admin still sees super_admin role', saRoles.json?.some((r: any) => r.name === 'super_admin'));

  // Permissions unchanged: admin still cannot touch the super admin account; super admin still has admin rights
  const demote = await api(ad, 'PUT', `/api/admin/users/${sa.id}/permissions`, { user_role: 'user' });
  check('A: admin still cannot change the (masked) super admin role', demote.status === 403);
  const assign = await api(ad, 'PUT', `/api/admin/users/${st.id}/permissions`, { role_id: superRole });
  check('A: admin still cannot assign super_admin', assign.status === 403);
  check('A: super admin keeps admin access', (await api(sa, 'GET', '/api/admin/roles')).status === 200);
  const db = await query('SELECT user_role FROM user_profiles WHERE id = $1', [sa.id]);
  check('A: DB role untouched', db.rows[0].user_role === 'super_admin');

  // ---------------- B. repository ----------------
  const pdf = '%PDF-1.4\n%phase1\n';
  const privDoc = await upload(rs, { title: 'Phase1 private', visibility: 'private', category: 'research_papers' }, { name: 'priv note.pdf', content: pdf, type: 'application/pdf' });
  check('B: researcher uploads a private PDF', privDoc.status === 201, privDoc.text);
  const pubDoc = await upload(st, { title: 'Phase1 public', visibility: 'all_members', tags: '["phase1tag"]' }, { name: 'shared.txt', content: 'hello', type: 'text/plain' });
  check('B: student uploads a members-visible file', pubDoc.status === 201, pubDoc.text);
  const saDoc = await upload(sa, { title: 'Phase1 by super admin', visibility: 'all_members' }, { name: 'sa.txt', content: 'x' });
  const privId = privDoc.json?.id;

  const onDisk = await query('SELECT file_path, filename, file_type FROM repository_documents WHERE id = $1', [privId]);
  check('B: stored path is inside documents/', /^documents\/\d+-\d+-priv_note\.pdf$/.test(onDisk.rows[0]?.file_path || ''), onDisk.rows[0]?.file_path);

  const dl = await api(rs, 'GET', `/api/repository/download/${privId}`);
  check('B: owner downloads with original name', dl.status === 200 && /priv note\.pdf/.test(dl.headers.get('content-disposition') || '') && dl.text === pdf);
  check('B: download keeps the PDF content type', (dl.headers.get('content-type') || '').startsWith('application/pdf'));
  check('B: download link with ?token= works (what the UI uses)',
    (await fetch(`${BASE}/api/repository/download/${privId}?token=${rs.token}`)).status === 200);

  const stList = await api(st, 'GET', '/api/repository');
  check('B: other member does not list a private document', !stList.json?.some((d: any) => d.id === privId));
  check('B: other member cannot download a private document by id', (await api(st, 'GET', `/api/repository/download/${privId}`)).status === 403);
  check('B: other member cannot get its url by id', (await api(st, 'GET', `/api/repository/url/${privId}`)).status === 403);
  check('B: other member cannot edit it', (await api(st, 'PUT', `/api/repository/${privId}`, { title: 'hacked' })).status === 403);
  check('B: other member cannot delete it', (await api(st, 'DELETE', `/api/repository/${privId}`)).status === 403);
  check('B: members do not get storage paths', stList.json?.every((d: any) => d.file_path === null || d.file_path === 'stored'));
  check('B: super admin uploader shown as admin to members', stList.json?.find((d: any) => d.id === saDoc.json?.id)?.uploader_role === 'admin');

  check('B: share by owner works', (await api(rs, 'PUT', `/api/repository/${privId}`, { visibility: 'shared', shared_with_users: [st.id] })).status === 200);
  check('B: shared member can now download', (await api(st, 'GET', `/api/repository/download/${privId}`)).status === 200);

  const view = await api(rs, 'GET', `/api/repository/url/${privId}`);
  check('B: url endpoint returns a download path', view.json?.url === `/api/repository/download/${privId}` && view.json?.is_external === false);

  check('B: path traversal in file name is neutralised', (await upload(rs, { title: 't' }, { name: '../../etc/passwd.txt', content: 'x' })).json?.filename === 'passwd.txt'
    || (await query("SELECT 1 FROM repository_documents WHERE file_path LIKE '%..%'")).rows.length === 0);
  check('B: blocked type (.html) is refused', (await upload(rs, { title: 'h' }, { name: 'x.html', content: '<b>' })).status === 400);
  check('B: fake PDF is refused', (await upload(rs, { title: 'f' }, { name: 'fake.pdf', content: 'nope' })).status === 400);
  check('B: private link host is refused', (await upload(rs, { title: 'l', document_url: 'http://127.0.0.1/x' })).status === 400);

  // A rejected link must not leave the uploaded file behind on disk
  const before = (await query('SELECT COUNT(*)::int AS n FROM repository_documents')).rows[0].n;
  const orphan = await upload(rs, { title: 'o', document_url: 'http://10.0.0.1/x' }, { name: 'orphan-probe.txt', content: 'x' });
  check('B: bad link with a file is refused', orphan.status === 400);
  check('B: no row created for refused upload', (await query('SELECT COUNT(*)::int AS n FROM repository_documents')).rows[0].n === before);

  const big = await upload(rs, { title: 'big' }, { name: 'big.bin', content: new Uint8Array(51 * 1024 * 1024) });
  check('B: files over 50 MB are refused with "File too large"', big.status === 400 && /too large/i.test(big.json?.error || ''), `${big.status} ${big.text.slice(0, 120)}`);
  if (process.env.UPLOAD_DIR) {
    const files = fs.readdirSync(path.join(process.env.UPLOAD_DIR, 'documents'));
    check('B: refused uploads leave no file on disk', !files.some((f) => /orphan-probe|big\.bin|fake\.pdf|x\.html/.test(f)), files.join(','));
    check('B: accepted upload exists on disk', files.some((f) => f.endsWith('-priv_note.pdf')));
  }
  const viaAdminMount = await upload(ad, { title: 'Phase1 admin mount' }, { name: 'a.txt', content: 'a' }, '/api/admin/repository/upload');
  check('B: upload through /api/admin/repository behaves the same', viaAdminMount.status === 201);

  // Admin mount: same router, gated by view_repository / edit / delete permissions
  check('B: /api/admin/repository list blocked for plain member', (await api(st, 'GET', '/api/admin/repository')).status === 403);
  check('B: /api/admin/repository list open to admin', (await api(ad, 'GET', '/api/admin/repository')).status === 200);
  check('B: /api/admin/repository list open to lab manager (view_repository)', (await api(lm, 'GET', '/api/admin/repository')).status === 200);

  // Admin sees everything; lab manager (no admin tier) does not list another's private doc
  const adList = await api(ad, 'GET', '/api/admin/repository');
  check('B: admin lists the private document', adList.json?.some((d: any) => d.id === privId));
  check('B: lab manager with delete_repository_all can delete another member\'s document (current rule)',
    (await api(lm, 'DELETE', `/api/repository/${pubDoc.json?.id}`)).status === 200);

  // Cleanup through the API so the stored files go too
  const left = await query("SELECT id FROM repository_documents WHERE uploaded_by IN (SELECT id FROM user_profiles WHERE email LIKE '%@phase1.test')");
  for (const d of left.rows) await api(ad, 'DELETE', `/api/repository/${d.id}`);
  // Remove the test people and the test role so they never show up in Manage Users. Audit rows keep their ids.
  try {
    // only this test's own actions: these accounts exist nowhere else
    await query("DELETE FROM audit_logs WHERE performed_by IN (SELECT id FROM user_profiles WHERE email LIKE '%@phase1.test')");
    await query("DELETE FROM user_profiles WHERE email LIKE '%@phase1.test'");
    await query("DELETE FROM users WHERE email LIKE '%@phase1.test'");
    await query("DELETE FROM roles WHERE description = 'phase1 test role'");
  } catch (e: any) {
    console.log(`(cleanup) could not delete test users, deactivating them instead: ${e.message}`);
    await query("UPDATE user_profiles SET is_active = false WHERE email LIKE '%@phase1.test'");
  }

  console.log(`\nPhase 1: ${passed} passed, ${failed} failed`);
  await pool.end();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
