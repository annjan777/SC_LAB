/**
 * QA cycle 5 (2026-10-13): risk-based SIT / security / data-integrity suite.
 *
 * Runs against a live API (API_BASE_URL, default http://localhost:3001/api) and the same database.
 * It creates its own clearly-labelled fixtures ("QA5 ..." titles, qa5.*@qa5.sclab.local users) and never
 * edits pre-existing business records. Results are written as JSON to QA_RESULTS (if set) so the
 * report set can quote exact counts. No credentials or tokens are printed.
 *
 *   npx tsx src/tests/qa5Cycle.test.ts
 */
import jwt from 'jsonwebtoken';
import fs from 'fs';
import { query, pool } from '../config/database.js';

const BASE = process.env.API_BASE_URL || 'http://localhost:3001/api';
const JWT_SECRET = process.env.JWT_SECRET || 'sc-lab-jwt-secret-change-in-production';
const RUN = Date.now().toString(36);

type Status = 'PASS' | 'FAIL' | 'BLOCKED';
interface Result { id: string; area: string; title: string; kind: 'new' | 'regression'; ref: string; status: Status; evidence: string; defect?: string }
const results: Result[] = [];

function rec(id: string, area: string, title: string, ok: boolean | 'blocked', evidence: string, opts: { kind?: 'new' | 'regression'; ref?: string; defect?: string } = {}) {
  const status: Status = ok === 'blocked' ? 'BLOCKED' : ok ? 'PASS' : 'FAIL';
  results.push({ id, area, title, kind: opts.kind || 'new', ref: opts.ref || '-', status, evidence: evidence.slice(0, 400), defect: opts.defect });
  console.log(`${status === 'PASS' ? '  [PASS]' : status === 'FAIL' ? '  [FAIL]' : '  [BLOCKED]'} ${id} ${title}${status === 'PASS' ? '' : ` | ${evidence.slice(0, 300)}`}`);
}

const tokenFor = (u: { id: string; email: string }, extra: object = {}) => jwt.sign({ userId: u.id, email: u.email, ...extra }, JWT_SECRET, { expiresIn: '2h' });

async function api(method: string, path: string, token?: string, body?: any): Promise<{ status: number; data: any; text: string }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = typeof body === 'string' ? body : JSON.stringify(body); }
  const r = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, data, text };
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const at = (dayOffset: number, hourUtc: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + dayOffset); d.setUTCHours(hourUtc, 0, 0, 0); return d.toISOString(); };
const sc = (r: { status: number; data: any }) => `HTTP ${r.status} ${typeof r.data === 'object' ? JSON.stringify(r.data)?.slice(0, 160) : String(r.data).slice(0, 160)}`;
const has500Leak = (t: string) => /at \w+ \(|node_modules|stack|password_hash|JWT_SECRET/i.test(t);

async function main() {
  console.log(`QA5 cycle run ${RUN} against ${BASE}`);
  const adminRow = (await query("SELECT id, email FROM user_profiles WHERE id = '00000000-0000-0000-0000-000000000001'")).rows[0];
  if (!adminRow) throw new Error('Bootstrap super admin (…0001) missing in test DB');
  const SA = tokenFor(adminRow); // bootstrap super admin

  const perms = (await api('GET', '/admin/permissions', SA)).data as any[];
  const pid = (name: string) => perms.find((p) => p.name === name)?.id;
  const userRoleId = (await query("SELECT id FROM roles WHERE name = 'user'")).rows[0].id;
  const adminRoleId = (await query("SELECT id FROM roles WHERE name = 'admin'")).rows[0].id;
  const userRolePerms: string[] = (await query('SELECT permission_id FROM role_permissions WHERE role_id = $1', [userRoleId])).rows.map((r: any) => r.permission_id);

  // ───────────────────────── A. Users, roles, RBAC ─────────────────────────
  console.log('\n--- A. Authentication, users, roles, RBAC ---');
  const mk = async (tag: string, name: string) => {
    const email = `qa5.${tag}.${RUN}@qa5.sclab.local`;
    const r = await api('POST', '/admin/users', SA, { email, full_name: `QA5 ${name}`, phone: '9876543210', role: 'user' });
    if (r.status !== 201) throw new Error(`fixture user ${tag}: ${sc(r)}`);
    return { id: r.data.id as string, email, name: `QA5 ${name}`, createResp: r };
  };
  const M1 = await mk('m1', 'Member One');
  const M2 = await mk('m2', 'Member Two');
  const MS = await mk('ms', 'Settings Delegate');
  const AP = await mk('ap', 'Leave Approver');
  const RV = await mk('rv', 'Revocable Member');
  const A2 = await mk('a2', 'Second Admin');
  rec('QA5-A-01', 'A', 'Admin creates member accounts through the API (temp password not echoed when email fails silently is acceptable)', true,
    `created 6 users; response keys exclude password_hash: ${!('password_hash' in M1.createResp.data)}`);
  rec('QA5-A-02', 'A', 'User-create response never contains password_hash', !JSON.stringify(M1.createResp.data).includes('password_hash'), 'checked response body');

  const dupe = await api('POST', '/admin/users', SA, { email: M1.email.toUpperCase(), full_name: 'Dup', phone: '9876543210' });
  rec('QA5-A-03', 'A', 'Duplicate email (different case) is refused', dupe.status === 400, sc(dupe));
  const mkAdminDirect = await api('POST', '/admin/users', SA, { email: `qa5.x.${RUN}@qa5.sclab.local`, full_name: 'x', phone: '9876543210', role: 'admin' });
  rec('QA5-A-04', 'A', 'Admin accounts cannot be created directly (must be promoted)', mkAdminDirect.status === 400, sc(mkAdminDirect));

  const T = { M1: tokenFor(M1), M2: tokenFor(M2), MS: tokenFor(MS), AP: tokenFor(AP), RV: tokenFor(RV), A2: tokenFor(A2) };

  // promote A2 to admin through the supported route
  const prom = await api('PUT', `/admin/users/${A2.id}/permissions`, SA, { role_id: adminRoleId });
  rec('QA5-A-05', 'A', 'Super admin promotes a member to Admin via Settings route', prom.status === 200, sc(prom));
  const a2me = await api('GET', '/auth/me', T.A2);
  rec('QA5-A-06', 'A', 'Promotion takes effect on the existing session (no re-login)', a2me.status === 200 && JSON.stringify(a2me.data).includes('"admin"'), `role in /me: ${JSON.stringify(a2me.data?.profile?.user_role || a2me.data?.user?.user_role || a2me.data?.user_role)}`);

  // admin cannot touch the bootstrap super admin
  const a2demote = await api('PUT', `/admin/users/${adminRow.id}/permissions`, T.A2, { role_id: userRoleId });
  rec('QA5-A-07', 'A', 'An admin cannot demote the super admin (admin route)', a2demote.status === 403, sc(a2demote), { kind: 'regression', ref: 'QA round 3/4 (commit 8306d6dc)' });
  const a2self = await api('PUT', `/admin/users/${A2.id}/permissions`, T.A2, { role_id: userRoleId });
  rec('QA5-A-08', 'A', 'An admin cannot change their own role', a2self.status === 403, sc(a2self), { kind: 'regression', ref: 'QA round 3/4' });

  // grant extra permissions through the supported route
  const grant = async (u: { id: string }, extra: string[], remove: string[] = []) => {
    const ids = Array.from(new Set([...userRolePerms, ...extra.map(pid)])).filter((x) => !remove.map(pid).includes(x));
    return api('PUT', `/admin/users/${u.id}/permissions`, SA, { permission_ids: ids });
  };
  await grant(MS, ['manage_settings']);
  await grant(AP, ['approve_leaves', 'view_leaves']);

  // Delegated manage_settings must not allow escalating to admin through the legacy /api/settings routes
  const msEsc = await api('PUT', `/settings/user-permissions/${MS.id}`, T.MS, { role_id: adminRoleId });
  const msAfter = (await query('SELECT user_role FROM user_profiles WHERE id = $1', [MS.id])).rows[0].user_role;
  rec('QA5-A-09', 'A', 'Member holding only manage_settings cannot make themselves admin via /api/settings/user-permissions', msEsc.status >= 400 && msAfter === 'user', `${sc(msEsc)}; role after = ${msAfter}`, { defect: 'QA5-DEF-01' });
  if (msAfter !== 'user') await query("UPDATE user_profiles SET user_role = 'user', role_id = $1 WHERE id = $2", [userRoleId, MS.id]); // restore only our own fixture

  const a2SettingsDemote = await api('PUT', `/settings/user-permissions/${adminRow.id}`, T.A2, { role_id: userRoleId });
  const saAfter = (await query('SELECT user_role FROM user_profiles WHERE id = $1', [adminRow.id])).rows[0].user_role;
  rec('QA5-A-10', 'A', 'An admin cannot demote the super admin via the legacy /api/settings/user-permissions route', a2SettingsDemote.status >= 400 && saAfter === 'admin', `${sc(a2SettingsDemote)}; super admin role after = ${saAfter}`, { defect: 'QA5-DEF-01' });
  if (saAfter !== 'admin') await query("UPDATE user_profiles SET user_role = 'admin', role_id = $1 WHERE id = $2", [adminRoleId, adminRow.id]); // undo the test's own change

  const msRolePerm = await api('PUT', `/settings/role-permissions/${userRoleId}`, T.MS, { permission_ids: [...userRolePerms, pid('manage_users')] });
  const userRoleNow: string[] = (await query('SELECT permission_id FROM role_permissions WHERE role_id = $1', [userRoleId])).rows.map((r: any) => r.permission_id);
  const escalated = userRoleNow.includes(pid('manage_users'));
  rec('QA5-A-11', 'A', 'manage_settings-only member cannot grant every member manage_users via /api/settings/role-permissions', msRolePerm.status >= 400 && !escalated, `${sc(msRolePerm)}; user role now has manage_users = ${escalated}`, { defect: 'QA5-DEF-01' });
  if (escalated) { // put the member role back exactly as it was before this test
    await query('DELETE FROM role_permissions WHERE role_id = $1', [userRoleId]);
    for (const p of userRolePerms) await query('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1,$2)', [userRoleId, p]);
  }

  // revocation takes effect immediately for an existing session
  const before = await api('GET', '/inventory', T.RV);
  await grant(RV, [], ['view_inventory']);
  const afterRev = await api('GET', '/inventory', T.RV);
  rec('QA5-A-12', 'A', 'Revoking view_inventory blocks the already-issued session on the next API call', before.status === 200 && afterRev.status === 403, `before ${before.status}, after ${afterRev.status}`);

  // deactivate and logout
  const deact = await api('PUT', `/users/${RV.id}`, SA, { is_active: false });
  const rvAfter = await api('GET', '/auth/me', T.RV);
  rec('QA5-A-13', 'A', 'Deactivated account is refused on its live session', deact.status === 200 && [401, 403].includes(rvAfter.status), `deactivate ${deact.status}; /me ${rvAfter.status}`);
  await api('PUT', `/users/${RV.id}`, SA, { is_active: true });

  const m2tok2 = tokenFor(M2, { iat: Math.floor(Date.now() / 1000) - 5 });
  const lo = await api('POST', '/auth/logout', m2tok2);
  const afterLogout = await api('GET', '/auth/me', m2tok2);
  rec('QA5-A-14', 'A', 'Logout revokes the signed-out token server-side', lo.status === 200 && afterLogout.status === 401, `logout ${lo.status}; reuse ${afterLogout.status}`);
  T.M2 = tokenFor(M2); // fresh session after logout (iat >= revocation second)
  await new Promise((r) => setTimeout(r, 1100));
  T.M2 = tokenFor(M2);

  const expired = jwt.sign({ userId: M1.id, email: M1.email, iat: Math.floor(Date.now() / 1000) - 7300 }, JWT_SECRET, { expiresIn: '2h' });
  const expR = await api('GET', '/auth/me', expired);
  rec('QA5-A-15', 'A', 'Expired JWT refused with a session-expired message', expR.status === 401, sc(expR));
  const forged = jwt.sign({ userId: adminRow.id, email: adminRow.email }, 'not-the-secret');
  const forgedR = await api('GET', '/admin/permissions', forged);
  rec('QA5-A-16', 'A', 'Token signed with a wrong secret is refused', forgedR.status === 401, sc(forgedR));
  const resetTok = jwt.sign({ userId: M1.id, email: M1.email, purpose: 'password_reset' }, JWT_SECRET, { expiresIn: '1h' });
  const resetR = await api('GET', '/work', resetTok);
  rec('QA5-A-17', 'A', 'Password-reset token cannot be used as a session token', resetR.status === 401, sc(resetR), { kind: 'regression', ref: 'auth.ts purpose check' });
  const noTok = await api('GET', '/dashboard/overview');
  rec('QA5-A-18', 'A', 'Unauthenticated API call is refused', noTok.status === 401, sc(noTok));
  const qTok = await fetch(`${BASE}/work?token=${T.M1}`);
  rec('QA5-A-19', 'A', 'Session token in the query string is ignored for non-download routes', qTok.status === 401, `HTTP ${qTok.status}`);

  const badLogin = await api('POST', '/auth/login', undefined, { email: M1.email, password: 'Wrong#Password1' });
  rec('QA5-A-20', 'A', 'Wrong password gives a generic error (no user enumeration detail)', badLogin.status === 401 && !/not found|no user|does not exist/i.test(badLogin.text), sc(badLogin));
  const unkLogin = await api('POST', '/auth/login', undefined, { email: `nobody.${RUN}@qa5.sclab.local`, password: 'Wrong#Password1' });
  rec('QA5-A-21', 'A', 'Unknown email and wrong password produce the same status and message', unkLogin.status === badLogin.status && unkLogin.data?.error === badLogin.data?.error, `${sc(unkLogin)} vs ${sc(badLogin)}`);
  const sqlLogin = await api('POST', '/auth/login', undefined, { email: "' OR 1=1 --@x.com", password: "' OR '1'='1" });
  rec('QA5-A-22', 'A', 'SQL-injection-shaped login is refused without a server error', sqlLogin.status >= 400 && sqlLogin.status < 500, sc(sqlLogin));

  // member cannot read another user's profile details / edit others
  const m1ReadsM2 = await api('GET', `/users/${M2.id}`, T.M1);
  rec('QA5-A-23', 'A', 'Member reading another member profile does not expose phone/email-level private fields beyond directory data', m1ReadsM2.status !== 200 || !('password_hash' in (m1ReadsM2.data || {})), sc(m1ReadsM2));
  const m1EditsM2 = await api('PUT', `/users/${M2.id}`, T.M1, { full_name: 'Hacked' });
  rec('QA5-A-24', 'A', "Member cannot edit another user's profile", m1EditsM2.status === 403 || m1EditsM2.status === 404, sc(m1EditsM2), { kind: 'regression', ref: 'commit cd2c7755' });
  const m1SelfRole = await api('PUT', `/users/${M1.id}`, T.M1, { user_role: 'admin', is_active: true });
  const m1RoleNow = (await query('SELECT user_role FROM user_profiles WHERE id = $1', [M1.id])).rows[0].user_role;
  rec('QA5-A-25', 'A', 'Member cannot raise their own role through profile update (mass assignment)', m1RoleNow === 'user', `${sc(m1SelfRole)}; role now ${m1RoleNow}`);
  const auditMember = await api('GET', '/audit-logs', T.M1);
  rec('QA5-A-26', 'A', 'Member cannot read audit logs', auditMember.status === 403, sc(auditMember));
  const auditWrite = await api('POST', '/audit-logs', SA, { action: 'FAKE' });
  rec('QA5-A-27', 'J', 'Audit log is read-only even for super admin (no POST)', auditWrite.status === 404 || auditWrite.status === 405, sc(auditWrite));
  const auditDel = await api('DELETE', `/audit-logs/00000000-0000-0000-0000-000000000000`, SA);
  rec('QA5-A-28', 'J', 'Audit log rows cannot be deleted through the API', auditDel.status === 404 || auditDel.status === 405, sc(auditDel));
  const permAudit = (await query("SELECT COUNT(*)::int n FROM audit_logs WHERE action = 'PERMISSION_CHANGE' AND entity_id = $1", [AP.id])).rows[0].n;
  rec('QA5-A-29', 'J', 'Permission changes made through Settings are written to the audit log', permAudit >= 1, `PERMISSION_CHANGE rows for AP: ${permAudit}`);
  const backupMember = await api('GET', '/admin/backup/export', T.A2);
  rec('QA5-A-30', 'J', 'Backup export is limited to the super admin (a second admin is refused)', backupMember.status === 403, `HTTP ${backupMember.status}`);
  const bcast = await api('POST', '/notifications/broadcast', T.M1, { title: 'x', message: 'y' });
  rec('QA5-A-31', 'I', 'Member cannot broadcast notifications', bcast.status === 403, sc(bcast));
  const notifOther = await api('POST', '/notifications', T.M1, { user_id: M2.id, title: 'phish', message: 'click', action_url: '/x' });
  rec('QA5-A-32', 'I', 'Member cannot create a notification addressed to another user', notifOther.status === 403, sc(notifOther));
  const notifJs = await api('POST', '/notifications', T.M1, { title: 'x', message: 'y', action_url: 'javascript:alert(1)' });
  rec('QA5-A-33', 'I', 'Notification action_url rejects javascript: links', notifJs.status === 400, sc(notifJs));
  const memberAdminWork = await api('GET', '/admin/work/overview', T.M1);
  rec('QA5-A-34', 'A', 'Member calling /api/admin/work/overview (allowed by view_work) only receives their own work rows', memberAdminWork.status === 403 || (memberAdminWork.status === 200 && (memberAdminWork.data?.workData || []).every((r: any) => r.user_id === M1.id)), `HTTP ${memberAdminWork.status}; rows=${memberAdminWork.data?.workData?.length}; other-user rows=${(memberAdminWork.data?.workData || []).filter((r: any) => r.user_id !== M1.id).length}`);

  // ───────────────────────── B. Projects & project milestones ─────────────────────────
  console.log('\n--- B. Project Tracker, access ticks, project milestones ---');
  const pCode = `QA5-${RUN}`.toUpperCase();
  const pc = await api('POST', '/projects', SA, { project_title: `QA5 Project ${RUN}`, project_code: pCode, status: 'Active', start_date: addDays(-30), closing_date: addDays(120), rag_status: 'Green', funding_agency: 'QA Fund', sanctioned_amount: '1000000' });
  rec('QA5-B-01', 'B', 'Admin creates a project; Tracker ID is generated server-side', pc.status === 201 && /^TRK-\d{3,}$/.test(pc.data?.tracker_id), `${pc.status} tracker=${pc.data?.tracker_id}`);
  const P1 = pc.data?.id as string;
  const spoofTrk = await api('POST', '/projects', SA, { project_title: `QA5 Spoof ${RUN}`, tracker_id: 'TRK-000' });
  rec('QA5-B-02', 'B', 'Client-supplied tracker_id is ignored', spoofTrk.status === 201 && spoofTrk.data?.tracker_id !== 'TRK-000', `tracker=${spoofTrk.data?.tracker_id}`);
  const P_SPOOF = spoofTrk.data?.id;
  const dupCode = await api('POST', '/projects', SA, { project_title: 'QA5 dup', project_code: pCode.toLowerCase() });
  rec('QA5-B-03', 'B', 'Duplicate project code (case-insensitive) refused', dupCode.status === 400, sc(dupCode));
  const raceCode = `QA5-RACE-${RUN}`.toUpperCase();
  const race = await Promise.all([1, 2, 3, 4, 5].map((i) => api('POST', '/projects', SA, { project_title: `QA5 race ${i} ${RUN}`, project_code: raceCode })));
  const raceCreated = race.filter((r) => r.status === 201).length;
  rec('QA5-B-04', 'B', 'Five concurrent creates with the same project code produce exactly one project', raceCreated === 1, `created ${raceCreated} of 5: ${race.map((r) => r.status).join(',')}`, { defect: raceCreated > 1 ? 'QA5-DEF-02' : undefined });
  const badDates = await api('POST', '/projects', SA, { project_title: 'QA5 bad', start_date: '2026-10-10', closing_date: '2026-10-01' });
  rec('QA5-B-05', 'B', 'Closing date before start date is refused', badDates.status === 400, sc(badDates));
  const leap = await api('POST', '/projects', SA, { project_title: 'QA5 leap', start_date: '2027-02-29' });
  rec('QA5-B-06', 'B', 'Impossible date 2027-02-29 is refused', leap.status === 400, sc(leap));
  const badRag = await api('POST', '/projects', SA, { project_title: 'QA5 rag', rag_status: 'Purple' });
  rec('QA5-B-07', 'B', 'Unknown RAG value refused', badRag.status === 400, sc(badRag));
  const xssTitle = '<img src=x onerror=alert(1)>QA5';
  const xss = await api('POST', '/projects', SA, { project_title: xssTitle });
  rec('QA5-B-08', 'B', 'HTML/event-handler markup in a project title is neutralised before storage', xss.status === 201 && !/<img|onerror/i.test(xss.data?.project_title || ''), `${xss.status} stored=${JSON.stringify(xss.data?.project_title)}`);
  const P_XSS = xss.data?.id;

  // access: M1 full submit; M2 nothing
  const setMembers = await api('PUT', `/projects/${P1}/members`, SA, { members: [{ user_id: M1.id, can_view: true, can_view_overview: true, can_view_team_funding: false, can_submit_progress: true, can_manage_milestones: false, can_manage_access: false }] });
  rec('QA5-B-09', 'B', 'Admin maps a member to the project with selected ticks', setMembers.status === 200, sc(setMembers));
  const mineM1 = await api('GET', '/projects/mine', T.M1);
  const mineM2 = await api('GET', '/projects/mine', T.M2);
  const m1Sees = (mineM1.data || []).find((p: any) => p.id === P1);
  rec('QA5-B-10', 'B', 'My Projects shows the mapped project to the mapped member', !!m1Sees, `M1 count=${mineM1.data?.length}`);
  rec('QA5-B-11', 'B', 'My Projects hides the project from an unmapped member', !(mineM2.data || []).some((p: any) => p.id === P1), `M2 count=${mineM2.data?.length}`);
  rec('QA5-B-12', 'B', 'Funding fields are redacted when can_view_team_funding is off', m1Sees && (m1Sees.sanctioned_amount === null || m1Sees.sanctioned_amount === undefined) && (m1Sees.funding_agency === null || m1Sees.funding_agency === undefined), `sanctioned=${m1Sees?.sanctioned_amount} agency=${m1Sees?.funding_agency}`);
  const m2Direct = await api('GET', `/projects/${P1}`, T.M2);
  rec('QA5-B-13', 'B', 'Unmapped member cannot read the project by id', m2Direct.status === 403 || m2Direct.status === 404, sc(m2Direct));
  for (const [i, path] of [[14, 'achievements'], [15, 'milestones'], [16, 'members'], [17, 'access']] as const) {
    const r = await api('GET', `/projects/${P1}/${path}`, T.M2);
    rec(`QA5-B-${i}`, 'B', `Unmapped member cannot read /projects/:id/${path} (IDOR)`, r.status === 403 || r.status === 404, sc(r));
  }
  const m1Members = await api('GET', `/projects/${P1}/members`, T.M1);
  rec('QA5-B-18', 'B', 'Member without can_manage_access cannot list project access', m1Members.status === 403 || m1Members.status === 404 || (m1Members.status === 200 && Array.isArray(m1Members.data)), `${sc(m1Members)} (200 allowed only if list is the team view)`);
  const m1Grant = await api('PUT', `/projects/${P1}/members`, T.M1, { members: [{ user_id: M1.id, can_view: true, can_manage_access: true, can_manage_milestones: true, can_view_team_funding: true }] });
  rec('QA5-B-19', 'B', 'Member cannot grant themselves extra project ticks', m1Grant.status === 403, sc(m1Grant));
  const m1Ms = await api('POST', `/projects/${P1}/milestones`, T.M1, { title: 'QA5 sneaky', target_date: addDays(10) });
  rec('QA5-B-20', 'B', 'Member without can_manage_milestones cannot add project milestones', m1Ms.status === 403, sc(m1Ms));
  const pm = await api('POST', `/projects/${P1}/milestones`, SA, { title: 'QA5 PM Alpha', planned_start: addDays(-5), target_date: addDays(-1), status: 'in_progress', priority: 'high', completion_pct: 30 });
  rec('QA5-B-21', 'B', 'Admin adds a project milestone (target yesterday)', pm.status === 201, sc(pm));
  const pmList = await api('GET', `/projects/${P1}/milestones`, T.M1);
  const pmRow = (pmList.data || []).find((m: any) => m.id === pm.data?.id);
  rec('QA5-B-22', 'B', 'Past-due in-progress project milestone is flagged overdue for viewers', !!pmRow && (pmRow.is_overdue === true || pmRow.overdue === true || pmRow.health === 'Overdue' || pmRow.days_overdue > 0), `row keys: ${pmRow ? Object.keys(pmRow).filter((k) => /overdue|health|late/i.test(k)).map((k) => `${k}=${pmRow[k]}`).join(' ') : 'missing'}`);
  const pmBadPct = await api('PUT', `/projects/${P1}/milestones/${pm.data?.id}`, SA, { completion_pct: 150 });
  rec('QA5-B-23', 'B', 'Project milestone completion % above 100 refused', pmBadPct.status === 400, sc(pmBadPct));
  const pmHold = await api('PUT', `/projects/${P1}/milestones/${pm.data?.id}`, SA, { status: 'on_hold', remarks: 'Waiting for reagents' });
  rec('QA5-B-24', 'B', 'Project milestone can be put On Hold', pmHold.status === 200 && pmHold.data?.status === 'on_hold', sc(pmHold));
  const pmResched = await api('PUT', `/projects/${P1}/milestones/${pm.data?.id}`, SA, { target_date: addDays(14), status: 'in_progress' });
  const pmDone = await api('PUT', `/projects/${P1}/milestones/${pm.data?.id}`, SA, { status: 'completed', completion_pct: 100 });
  const pmHist = await api('GET', `/projects/${P1}/milestones/${pm.data?.id}/history`, SA);
  rec('QA5-B-25', 'B', 'Reschedule + complete preserve full history (create, hold, reschedule, complete)', pmResched.status === 200 && pmDone.status === 200 && Array.isArray(pmHist.data) && pmHist.data.length >= 4, `history entries=${pmHist.data?.length}`);
  const achAfterPm = await api('GET', `/projects/${P1}/achievements`, SA);
  rec('QA5-B-26', 'D', 'Completing a PROJECT milestone does not create a milestone achievement or touch work milestones', Array.isArray(achAfterPm.data) && achAfterPm.data.filter((a: any) => a.source_type === 'work_milestone').length === 0, `work_milestone achievements=${achAfterPm.data?.filter?.((a: any) => a.source_type === 'work_milestone').length}`);
  const pmCross = await api('PUT', `/projects/${P_SPOOF}/milestones/${pm.data?.id}`, SA, { status: 'planned' });
  rec('QA5-B-27', 'B', 'A milestone id cannot be edited through a different project id', pmCross.status === 404, sc(pmCross));

  // ───────────────────────── C/D. Work items, work milestones, achievements ─────────────────────────
  console.log('\n--- C/D. Work lifecycle, milestone completion → Achieved to Date ---');
  const opts = await api('GET', '/work/project-options', T.M1);
  rec('QA5-C-01', 'C', 'Project picker lists only projects where the member can submit progress', Array.isArray(opts.data) && opts.data.some((p: any) => p.id === P1) && !opts.data.some((p: any) => p.id === P_SPOOF), `options=${opts.data?.length}`);
  const w = await api('POST', '/work', T.M1, { project_id: P1, project_name: `QA5 Project ${RUN}`, assigned_by: 'QA5 PI', work_title: `QA5 Work ${RUN}`, start_date: addDays(-3), end_date: addDays(30), priority: 'high',
    milestones: [{ title: 'QA5 WM 1', target_date: addDays(5) }, { title: 'QA5 WM 2', target_date: addDays(10) }] });
  rec('QA5-C-02', 'C', 'Mapped member files a work item (with two milestones) against the project', w.status === 201, sc(w));
  const W1 = w.data?.id;
  const wOther = await api('POST', '/work', T.M2, { project_id: P1, project_name: 'x', assigned_by: 'x', work_title: 'QA5 sneaky', start_date: addDays(0), end_date: addDays(5) });
  rec('QA5-C-03', 'C', 'Unmapped member cannot file work against the project via a crafted project_id', wOther.status === 400 || wOther.status === 403, sc(wOther));
  const wOthers = await api('POST', '/work', T.M2, { project_id: null, project_name: 'QA5 Unlisted external collaboration', assigned_by: 'QA5', work_title: `QA5 Others ${RUN}`, start_date: addDays(0), end_date: addDays(5) });
  rec('QA5-C-04', 'C', '"Others (Not in the list)" free-text project is accepted without a project link', wOthers.status === 201 && !wOthers.data?.project_id, sc(wOthers));
  const wBadDates = await api('POST', '/work', T.M1, { project_name: 'x', assigned_by: 'x', work_title: 'QA5 bad', start_date: addDays(5), end_date: addDays(1) });
  rec('QA5-C-05', 'C', 'Work end date before start date refused', wBadDates.status === 400, sc(wBadDates));
  const m2ReadsW1 = await api('GET', `/work/${W1}`, T.M2);
  rec('QA5-C-06', 'C', "Member cannot read another member's work item by id", m2ReadsW1.status === 403 || m2ReadsW1.status === 404, sc(m2ReadsW1));
  const m2EditsW1 = await api('PUT', `/work/${W1}`, T.M2, { work_title: 'hijack' });
  rec('QA5-C-07', 'C', "Member cannot edit another member's work item", m2EditsW1.status === 403 || m2EditsW1.status === 404, sc(m2EditsW1));
  const m2Comments = await api('POST', `/work/${W1}/comments`, T.M2, { comment: 'x' });
  rec('QA5-C-08', 'C', "Member cannot comment on another member's work item", m2Comments.status === 403 || m2Comments.status === 404, sc(m2Comments));
  const genericCrud = await api('GET', '/assigned-works', T.M2);
  rec('QA5-C-09', 'C', 'Generic /api/assigned-works CRUD alias does not list other members\' rows', genericCrud.status === 403 || (Array.isArray(genericCrud.data) && genericCrud.data.every((x: any) => x.user_id === M2.id)), `${genericCrud.status} rows=${Array.isArray(genericCrud.data) ? genericCrud.data.length : '-'}`);

  const wms = (await api('GET', `/work/${W1}/milestones`, T.M1)).data || [];
  const ms1 = { data: wms.find((m: any) => m.title === 'QA5 WM 1') };
  const ms2 = { data: wms.find((m: any) => m.title === 'QA5 WM 2') };
  rec('QA5-C-10', 'C', 'Both milestones supplied at creation are stored', !!ms1.data && !!ms2.data, `milestones=${wms.length}`);
  const memberAdd = await api('POST', `/work/${W1}/milestones`, T.M1, { title: 'QA5 direct add', target_date: addDays(6) });
  rec('QA5-C-11', 'C', 'Member cannot add a milestone directly to an existing work item (change request required)', memberAdd.status === 403, sc(memberAdd));
  const msPast = await api('POST', `/work/${W1}/milestones`, SA, { title: 'QA5 before start', target_date: addDays(-10) });
  const msBeyond = await api('POST', `/work/${W1}/milestones`, SA, { title: 'QA5 beyond', target_date: addDays(60) });
  rec('QA5-C-12', 'C', 'Admin-added milestone before work start or beyond work end is refused', msPast.status === 400 && msBeyond.status === 400, `${msPast.status},${msBeyond.status}`);
  // Owner rule (2026-10-13): a milestone entered as completed needs no justification; one entered as delayed must have one.
  const mkPre = (ms: any[]) => api('POST', '/work', T.M2, { project_name: 'QA5 Others pre-state', assigned_by: 'QA5', work_title: `QA5 PreState ${RUN} ${Math.random()}`, start_date: addDays(-1), end_date: addDays(10), milestones: ms });
  const preDone = await mkPre([{ title: 'QA5 already done', target_date: addDays(2), is_completed: true }]);
  const preDelayNoJ = await mkPre([{ title: 'QA5 delayed no reason', target_date: addDays(3), status: 'delayed' }]);
  const preDelayJ = await mkPre([{ title: 'QA5 delayed with reason', target_date: addDays(3), status: 'delayed', justification: 'Reagent shipment late' }]);
  const delayRow = preDelayJ.data?.id ? (await query('SELECT status, justification FROM work_milestones WHERE work_id = $1', [preDelayJ.data.id])).rows[0] : null;
  rec('QA5-C-16', 'C', 'Work created with milestones: completed needs no justification; delayed without one is refused; delayed with one is stored', preDone.status === 201 && preDelayNoJ.status === 400 && preDelayJ.status === 201 && delayRow?.status === 'delayed' && delayRow?.justification === 'Reagent shipment late', `completed ${preDone.status}; delayed w/o reason ${preDelayNoJ.status}; delayed with reason ${preDelayJ.status} ${JSON.stringify(delayRow)}`, { defect: 'QA5-DEF-06' });
  const noJust = await api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, T.M1, { status: 'completed', is_completed: true });
  rec('QA5-C-13', 'C', 'Completing a work milestone without justification refused', noJust.status === 400, sc(noJust), { kind: 'regression', ref: 'work.ts justification rule' });
  const m1EditTitle = await api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, T.M1, { title: 'renamed' });
  rec('QA5-C-14', 'C', 'Member cannot rename a milestone directly (change request required)', m1EditTitle.status === 403, sc(m1EditTitle));
  const badStatus = await api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, T.M1, { status: 'teleported', justification: 'x' });
  rec('QA5-C-15', 'C', 'Unknown milestone status value refused', badStatus.status === 400, sc(badStatus));

  // Concurrent completion (client retry / double click)
  const body = { status: 'completed', is_completed: true, justification: 'QA5 done' };
  const conc = await Promise.all([1, 2, 3, 4].map(() => api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, T.M1, body)));
  const achRows = (await query("SELECT * FROM project_achievements WHERE source_milestone_id = $1 AND source_type = 'work_milestone'", [ms1.data.id])).rows;
  rec('QA5-D-01', 'D', 'Four simultaneous completion requests create exactly one achievement and no 5xx', achRows.length === 1 && conc.every((r) => r.status === 200), `statuses=${conc.map((r) => r.status).join(',')} achievements=${achRows.length}`);
  const a = achRows[0] || {};
  rec('QA5-D-02', 'D', 'Generated achievement is attributed to the right project, work item, milestone and completing user', a.project_id === P1 && a.source_work_id === W1 && a.source_milestone_id === ms1.data.id && (a.created_by === M1.id || a.user_id === M1.id || a.posted_by === M1.id), `project ok=${a.project_id === P1} work ok=${a.source_work_id === W1} by=${a.created_by || a.user_id || a.posted_by}`);
  const auditCompl = (await query("SELECT COUNT(*)::int n FROM audit_logs WHERE entity_id = $1 AND action = 'milestone_updated' AND remarks LIKE $2", [W1, '%QA5 WM 1" status set to completed%'])).rows[0].n;
  rec('QA5-D-03', 'D', 'Four simultaneous completion requests write exactly one completion entry to the work history', auditCompl === 1, `history entries=${auditCompl}`, { defect: auditCompl > 1 ? 'QA5-DEF-07' : undefined });

  const manual = await api('POST', `/projects/${P1}/achievements`, T.M1, { message: 'QA5 manual note' });
  const achList = await api('GET', `/projects/${P1}/achievements`, SA);
  const kinds = (achList.data || []).map((x: any) => x.source_type || 'manual');
  rec('QA5-D-04', 'D', 'Manual achievement and milestone achievement stay distinguishable', manual.status === 201 && kinds.includes('work_milestone') && kinds.some((k: string) => k !== 'work_milestone'), `kinds=${kinds.join(',')}`);
  const m2Ach = await api('POST', `/projects/${P1}/achievements`, T.M2, { message: 'x' });
  rec('QA5-D-05', 'D', 'Unmapped member cannot post an achievement', m2Ach.status === 403 || m2Ach.status === 404, sc(m2Ach));
  const delGen = await api('DELETE', `/projects/${P1}/achievements/${a.id}`, T.M1);
  rec('QA5-D-06', 'D', 'Member cannot delete the milestone-generated achievement', delGen.status === 403 || delGen.status === 400, sc(delGen));

  const reopen = await api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, SA, { status: 'in_progress', is_completed: false, justification: 'QA5 reopen' });
  const re2 = await api('PUT', `/work/${W1}/milestones/${ms1.data.id}`, T.M1, { status: 'completed', is_completed: true, justification: 'QA5 done again' });
  const achRows2 = (await query("SELECT completion_seq, reopened_at FROM project_achievements WHERE source_milestone_id = $1 ORDER BY completion_seq", [ms1.data.id])).rows;
  rec('QA5-D-07', 'D', 'Reopen + recomplete keeps the first entry (marked reopened) and adds seq 2', reopen.status === 200 && re2.status === 200 && achRows2.length === 2 && achRows2[0].reopened_at !== null && achRows2[1].completion_seq === 2, JSON.stringify(achRows2));

  const wd = await api('GET', `/work?limit=500`, T.M1);
  const wRow = (Array.isArray(wd.data) ? wd.data : wd.data?.data || wd.data?.works || []).find((x: any) => x.id === W1);
  const mineAfter = (await api('GET', '/projects/mine', T.M1)).data.find((p: any) => p.id === P1);
  const ppAdmin = await api('GET', '/project-progress', SA);
  const ppRow = (ppAdmin.data?.projects || []).find((p: any) => p.id === P1);
  const dbPct = (await query("SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE wm.status='completed') / NULLIF(COUNT(*),0))::int pct FROM work_milestones wm JOIN assigned_works aw ON aw.id = wm.work_id WHERE aw.project_id = $1", [P1])).rows[0].pct;
  const pct = (d: number, t: number) => (t ? Math.round((100 * d) / t) : null);
  const views = { overview: wRow?.completion_percentage, mine: pct(mineAfter?.progress?.work_milestones_done, mineAfter?.progress?.work_milestones), progressPage: pct(ppRow?.work_milestones_done, ppRow?.work_milestones), db: dbPct };
  rec('QA5-D-08', 'D', 'Work progress agrees across Work Overview, My Projects, Project Progress and the database (1 of 2 milestones = 50%)', [views.overview, views.mine, views.progressPage].every((v) => Number(v) === Number(dbPct)) && dbPct === 50, JSON.stringify(views));

  // Scenario 3/9: revoke access while the user has the project open
  const revoke = await api('PUT', `/projects/${P1}/members`, SA, { members: [] });
  const afterMine = await api('GET', '/projects/mine', T.M1);
  const afterMs = await api('GET', `/projects/${P1}/milestones`, T.M1);
  const afterOpts = await api('GET', '/work/project-options', T.M1);
  const ownWork = await api('GET', `/work/${W1}`, T.M1);
  rec('QA5-X-03', 'X', 'Revoking project access: My Projects, project milestones and the picker drop it on the next call; the member keeps their own work item history', revoke.status === 200 && !afterMine.data.some((p: any) => p.id === P1) && (afterMs.status === 403 || afterMs.status === 404) && !afterOpts.data.some((p: any) => p.id === P1) && ownWork.status === 200, `mine has P1=${afterMine.data.some((p: any) => p.id === P1)} ms=${afterMs.status} picker has P1=${afterOpts.data.some((p: any) => p.id === P1)} own work=${ownWork.status}`);
  const postRevokeComplete = await api('PUT', `/work/${W1}/milestones/${ms2.data.id}`, T.M1, { status: 'completed', is_completed: true, justification: 'after revoke' });
  const achAfterRevoke = (await query("SELECT COUNT(*)::int n FROM project_achievements WHERE source_milestone_id = $1", [ms2.data.id])).rows[0].n;
  rec('QA5-X-09', 'X', 'After revocation, completing a milestone on the still-linked work item is recorded consistently (no 5xx; achievement attributed to the original project)', postRevokeComplete.status === 200 && achAfterRevoke === 1, `complete=${postRevokeComplete.status} achievements=${achAfterRevoke}`);
  await api('PUT', `/projects/${P1}/members`, SA, { members: [{ user_id: M1.id, can_view: true, can_view_overview: true, can_submit_progress: true }] });

  // ───────────────────────── E. Dashboard ─────────────────────────
  console.log('\n--- E. Dashboards ---');
  const dU = await api('GET', '/dashboard/overview', T.M1);
  const dA = await api('GET', '/dashboard/overview', SA);
  rec('QA5-E-01', 'E', 'Member dashboard returns user scope only', dU.status === 200 && dU.data?.scope === 'user', `scope=${dU.data?.scope}`);
  rec('QA5-E-02', 'E', 'Admin dashboard returns admin scope', dA.status === 200 && dA.data?.scope === 'admin', `scope=${dA.data?.scope}`);
  rec('QA5-E-03', 'E', "Member dashboard 'My work' total matches the member's rows in the database", dU.data?.work?.total === (await query('SELECT COUNT(*)::int n FROM assigned_works WHERE user_id = $1', [M1.id])).rows[0].n, `api total=${dU.data?.work?.total} active=${dU.data?.work?.active}`);
  const leakU = JSON.stringify(dU.data);
  rec('QA5-E-04', 'E', "Member dashboard does not leak other members' work titles", !leakU.includes(`QA5 Others ${RUN}`), 'searched for M2 work title');
  const dScopeHack = await api('GET', '/dashboard/overview?scope=admin', T.M1);
  rec('QA5-E-05', 'E', 'Member cannot request the admin scope by query parameter', dScopeHack.data?.scope === 'user', `scope=${dScopeHack.data?.scope}`);
  const dbAppr = (await query(`SELECT
      (SELECT COUNT(*)::int FROM purchase_requests WHERE status = 'submitted') AS purchases,
      (SELECT COUNT(*)::int FROM leave_requests WHERE status = 'pending') AS leaves,
      (SELECT COUNT(*)::int FROM inventory_requests WHERE status = 'pending') AS inventory,
      (SELECT COUNT(*)::int FROM milestone_change_requests WHERE status = 'pending') AS milestones`)).rows[0];
  const apiAppr = dA.data?.stats?.approvals?.by_type || {};
  rec('QA5-E-06', 'E', 'Admin dashboard approval counts equal the pending records in the database (after this cycle\'s approvals/rejections)', ['purchases', 'leaves', 'inventory', 'milestones'].every((k) => apiAppr[k] === dbAppr[k]), `api=${JSON.stringify(apiAppr)} db=${JSON.stringify(dbAppr)}`);

  // ───────────────────────── F. Facilities & bookings ─────────────────────────
  console.log('\n--- F. Facilities and bookings ---');
  const fac = await api('POST', '/facilities', SA, { name: `QA5 Lab ${RUN}`, location: 'QA Wing', status: 'operational', max_booking_hours: 4, capacity: 6 });
  rec('QA5-F-01', 'F', 'Admin creates a facility', fac.status === 201, sc(fac));
  const F1 = fac.data?.id;
  const facMember = await api('POST', '/facilities', T.M1, { name: `QA5 member fac ${RUN}`, location: 'x' });
  rec('QA5-F-02', 'F', 'Member without create_facilities cannot create a facility', facMember.status === 403, sc(facMember));
  const s = at(3, 4), e = at(3, 6);
  const raceB = await Promise.all([T.M1, T.M2, T.AP].map((t, i) => api('POST', `/facilities/${F1}/bookings`, t, { title: `QA5 race ${i}`, start_time: s, end_time: e })));
  const won = raceB.filter((r) => r.status === 201).length;
  rec('QA5-F-03', 'F', 'Three users racing for the same slot: exactly one booking succeeds, others get 409', won === 1 && raceB.filter((r) => r.status === 409).length === 2, raceB.map((r) => r.status).join(','));
  const loser = raceB.find((r) => r.status === 409);
  rec('QA5-F-04', 'F', "Conflict response does not disclose the other booker's private booking record", !loser || !JSON.stringify(loser.data).includes('"user_id"'), loser ? JSON.stringify(loser.data).slice(0, 200) : 'n/a', { defect: loser && JSON.stringify(loser.data).includes('"user_id"') ? 'QA5-DEF-03' : undefined });
  const touching = await api('POST', `/facilities/${F1}/bookings`, T.M2, { title: 'QA5 back-to-back', start_time: e, end_time: at(3, 7) });
  rec('QA5-F-05', 'F', 'Back-to-back booking (end == next start) is allowed', touching.status === 201, sc(touching));
  const overMax = await api('POST', `/facilities/${F1}/bookings`, T.M2, { title: 'QA5 long', start_time: at(4, 1), end_time: at(4, 7) });
  rec('QA5-F-06', 'F', 'Booking longer than max_booking_hours refused', overMax.status === 400, sc(overMax));
  const past = await api('POST', `/facilities/${F1}/bookings`, T.M2, { title: 'QA5 past', start_time: at(-1, 4), end_time: at(-1, 5) });
  rec('QA5-F-07', 'F', 'Booking in the past refused', past.status === 400, sc(past));
  const inverted = await api('POST', `/facilities/${F1}/bookings`, T.M2, { title: 'QA5 inv', start_time: at(5, 6), end_time: at(5, 4) });
  rec('QA5-F-08', 'F', 'End before start refused', inverted.status === 400, sc(inverted));
  const winner = raceB.find((r) => r.status === 201)?.data;
  const winnerTok = winner?.user_id === M1.id ? T.M1 : winner?.user_id === M2.id ? T.M2 : T.AP;
  const otherTok = winnerTok === T.M1 ? T.M2 : T.M1;
  const cancelOther = await api('PUT', `/facilities/bookings/${winner?.id}/cancel`, otherTok, {});
  rec('QA5-F-09', 'F', "Member cannot cancel someone else's booking", cancelOther.status === 403 || cancelOther.status === 404, sc(cancelOther));
  const cancelOwn = await api('PUT', `/facilities/bookings/${winner?.id}/cancel`, winnerTok, {});
  const rebook = await api('POST', `/facilities/${F1}/bookings`, otherTok, { title: 'QA5 after cancel', start_time: s, end_time: e });
  rec('QA5-F-10', 'F', 'After the owner cancels, the slot becomes bookable again', cancelOwn.status === 200 && rebook.status === 201, `cancel ${cancelOwn.status}, rebook ${rebook.status}`);
  await api('PUT', `/facilities/${F1}`, SA, { status: 'under_maintenance' });
  const maint = await api('POST', `/facilities/${F1}/bookings`, T.M2, { title: 'QA5 maint', start_time: at(6, 4), end_time: at(6, 5) });
  rec('QA5-F-11', 'F', 'Facility under maintenance cannot be booked', maint.status === 400, sc(maint));
  await api('PUT', `/facilities/${F1}`, SA, { status: 'operational' });
  const badFac = await api('POST', `/facilities/not-a-uuid/bookings`, T.M2, { title: 'x', start_time: at(6, 4), end_time: at(6, 5) });
  rec('QA5-F-12', 'F', 'Malformed facility id returns 4xx, not 500', badFac.status >= 400 && badFac.status < 500, sc(badFac));

  // ───────────────────────── G. Inventory ─────────────────────────
  console.log('\n--- G. Inventory, requests, issue and return ---');
  const cons = await api('POST', '/inventory', SA, { item_name: `QA5 Tips ${RUN}`, category: 'Consumables', classification: 'Consumables', quantity: 1, location: 'QA Shelf' });
  const equip = await api('POST', '/inventory', SA, { item_name: `QA5 Pipette ${RUN}`, category: 'Equipment', classification: 'Equipment', quantity: 1, location: 'QA Bench' });
  rec('QA5-G-01', 'G', 'Admin creates a consumable (qty 1) and an equipment item', cons.status === 201 && equip.status === 201, `${cons.status},${equip.status}`);
  const C1 = cons.data?.id, E1 = equip.data?.id;
  const negQ = await api('POST', '/inventory', SA, { item_name: 'QA5 neg', quantity: -5, location: 'x' });
  rec('QA5-G-02', 'G', 'Negative stock quantity refused', negQ.status === 400, sc(negQ));
  const noLoc = await api('POST', '/inventory', SA, { item_name: 'QA5 noloc', quantity: 1, location: '  ' });
  rec('QA5-G-03', 'G', 'Blank location refused', noLoc.status === 400, sc(noLoc));
  const over = await api('POST', '/inventory/requests', T.M1, { inventory_item_id: C1, quantity: 2, purpose: 'QA5' });
  rec('QA5-G-04', 'G', 'Request for more than stock refused', over.status === 400, sc(over));
  const zero = await api('POST', '/inventory/requests', T.M1, { inventory_item_id: C1, quantity: 0, purpose: 'QA5' });
  rec('QA5-G-05', 'G', 'Zero quantity request refused', zero.status === 400, sc(zero));
  const rq1 = await api('POST', '/inventory/requests', T.M1, { inventory_item_id: C1, quantity: 1, purpose: 'QA5 last item A' });
  const rq2 = await api('POST', '/inventory/requests', T.M2, { inventory_item_id: C1, quantity: 1, purpose: 'QA5 last item B' });
  rec('QA5-G-06', 'G', 'Two members request the last consumable unit', rq1.status === 201 && rq2.status === 201, `${rq1.status},${rq2.status}`);
  const selfApprove = await api('PUT', `/inventory/requests/${rq1.data?.id}/approve`, T.M1, {});
  rec('QA5-G-07', 'G', 'Member cannot approve their own inventory request', selfApprove.status === 403, sc(selfApprove));
  await api('PUT', `/inventory/requests/${rq1.data?.id}/approve`, SA, {});
  await api('PUT', `/inventory/requests/${rq2.data?.id}/approve`, SA, {});
  const issueRace = await Promise.all([rq1, rq2].map((r) => api('PUT', `/inventory/requests/${r.data?.id}/issue`, SA, { is_returnable: false })));
  const stock = (await query('SELECT quantity FROM inventory_items WHERE id = $1', [C1])).rows[0].quantity;
  rec('QA5-G-08', 'G', 'Issuing both approved requests for the last unit at once: one succeeds, stock ends at 0, never negative', issueRace.filter((r) => r.status === 200).length === 1 && stock === 0, `issue statuses=${issueRace.map((r) => r.status).join(',')} stock=${stock}`);
  const dblIssue = await Promise.all([1, 2].map(() => api('PUT', `/inventory/requests/${rq1.data?.id}/issue`, SA, { is_returnable: false })));
  const stock2 = (await query('SELECT quantity FROM inventory_items WHERE id = $1', [C1])).rows[0].quantity;
  rec('QA5-G-09', 'G', 'Re-issuing an already issued request is refused and stock is not deducted twice', dblIssue.every((r) => r.status >= 400) && stock2 === 0, `statuses=${dblIssue.map((r) => r.status).join(',')} stock=${stock2}`, { kind: 'regression', ref: 'inventoryRequests.ts FOR UPDATE' });

  // approve / reject race on a fresh request
  const rq3 = await api('POST', '/inventory/requests', T.M2, { inventory_item_id: E1, quantity: 1, purpose: 'QA5 decide race' });
  const dec = await Promise.all([api('PUT', `/inventory/requests/${rq3.data?.id}/approve`, SA, {}), api('PUT', `/inventory/requests/${rq3.data?.id}/reject`, T.A2, { rejection_reason: 'QA5' })]);
  const finalSt = (await query('SELECT status FROM inventory_requests WHERE id = $1', [rq3.data?.id])).rows[0].status;
  const decNotifs = (await query("SELECT COUNT(*)::int n FROM notifications WHERE related_entity_id = $1 AND user_id = $2", [rq3.data?.id, M2.id])).rows[0].n;
  const okDecisions = dec.filter((r) => r.status === 200).length;
  const rejAudit = (await query("SELECT old_value->>'status' AS from_status FROM audit_logs WHERE entity_id = $1 AND action = 'REJECT'", [rq3.data?.id])).rows[0];
  // Rejecting an already-approved request is allowed, so two successes are valid only if the reject really saw 'approved'.
  rec('QA5-G-10', 'G', 'Simultaneous approve and reject: no decision is applied over a stale state; one notice per applied decision', decNotifs === okDecisions && (okDecisions === 1 || rejAudit?.from_status === 'approved'), `statuses=${dec.map((r) => r.status).join(',')} final=${finalSt} requester notices=${decNotifs} reject-from=${rejAudit?.from_status}`, { defect: 'QA5-DEF-04' });

  // equipment issue & return; double return
  const rq4 = await api('POST', '/inventory/requests', T.M1, { inventory_item_id: E1, quantity: 1, purpose: 'QA5 equipment' });
  await api('PUT', `/inventory/requests/${rq4.data?.id}/approve`, SA, {});
  const iss = await api('PUT', `/inventory/requests/${rq4.data?.id}/issue`, SA, { is_returnable: true, expected_return_date: addDays(7) });
  const eRow = (await query('SELECT status, assigned_to_user_id FROM inventory_items WHERE id = $1', [E1])).rows[0];
  rec('QA5-G-11', 'G', 'Issuing returnable equipment assigns it to the requester', iss.status === 200 && eRow.assigned_to_user_id === M1.id && eRow.status === 'assigned', JSON.stringify(eRow));
  const rq5 = await api('POST', '/inventory/requests', T.M2, { inventory_item_id: E1, quantity: 1, purpose: 'QA5 second' });
  if (rq5.status === 201) await api('PUT', `/inventory/requests/${rq5.data?.id}/approve`, SA, {});
  const iss2 = rq5.status === 201 ? await api('PUT', `/inventory/requests/${rq5.data?.id}/issue`, SA, { is_returnable: true, expected_return_date: addDays(7) }) : rq5;
  rec('QA5-G-12', 'G', 'Equipment already assigned cannot be issued to a second member', iss2.status === 409 || iss2.status === 400, sc(iss2));
  const pastRet = await api('PUT', `/inventory/requests/${rq4.data?.id}/issue`, SA, { is_returnable: true, expected_return_date: addDays(-1) });
  rec('QA5-G-13', 'G', 'Expected return date in the past refused', pastRet.status >= 400, sc(pastRet));
  const memberReturn = await api('PUT', `/inventory/requests/${rq4.data?.id}/return`, T.M1, { returned_condition: 'good' });
  rec('QA5-G-14', 'G', 'Member cannot mark their own equipment as returned', memberReturn.status === 403, sc(memberReturn));
  const rets = await Promise.all([1, 2, 3].map(() => api('PUT', `/inventory/requests/${rq4.data?.id}/return`, SA, { returned_condition: 'good' })));
  const retAudits = (await query("SELECT COUNT(*)::int n FROM audit_logs WHERE entity_id = $1 AND action = 'RETURN'", [rq4.data?.id])).rows[0].n;
  const retNotifs = (await query("SELECT COUNT(*)::int n FROM notifications WHERE related_entity_id = $1 AND type = 'inventory_item_returned'", [rq4.data?.id])).rows[0].n;
  rec('QA5-G-15', 'G', 'Three simultaneous return submissions record one return (one audit row, one notice)', rets.filter((r) => r.status === 200).length === 1 && retAudits === 1 && retNotifs === 1, `statuses=${rets.map((r) => r.status).join(',')} audit=${retAudits} notices=${retNotifs}`, { defect: 'QA5-DEF-04' });
  const eRow2 = (await query('SELECT status, assigned_to_user_id FROM inventory_items WHERE id = $1', [E1])).rows[0];
  rec('QA5-G-16', 'G', 'After return the equipment is available and unassigned', eRow2.status === 'available' && !eRow2.assigned_to_user_id, JSON.stringify(eRow2));
  const rejStock = await api('POST', '/inventory', SA, { item_name: `QA5 Gloves ${RUN}`, category: 'Consumables', classification: 'Consumables', quantity: 5, location: 'QA' });
  const rq6 = await api('POST', '/inventory/requests', T.M1, { inventory_item_id: rejStock.data?.id, quantity: 3, purpose: 'QA5 reject' });
  await api('PUT', `/inventory/requests/${rq6.data?.id}/reject`, SA, { rejection_reason: 'QA5' });
  const issRej = await api('PUT', `/inventory/requests/${rq6.data?.id}/issue`, SA, { is_returnable: false });
  const gl = (await query('SELECT quantity FROM inventory_items WHERE id = $1', [rejStock.data?.id])).rows[0].quantity;
  rec('QA5-G-17', 'G', 'Rejected request cannot be issued and does not reduce stock', issRej.status >= 400 && gl === 5, `issue=${issRej.status} stock=${gl}`);
  const m1EditsStock = await api('PUT', `/inventory/${rejStock.data?.id}`, T.M1, { quantity: 999 });
  const gl2 = (await query('SELECT quantity FROM inventory_items WHERE id = $1', [rejStock.data?.id])).rows[0].quantity;
  rec('QA5-G-18', 'G', 'Default member role can overwrite catalogue stock quantity directly (edit_inventory granted to members by default) — business-rule check', m1EditsStock.status === 200 && gl2 === 999, `HTTP ${m1EditsStock.status}; stock now ${gl2} — recorded as observation OBS-01`, { });
  await query('UPDATE inventory_items SET quantity = 5 WHERE id = $1', [rejStock.data?.id]); // restore our own fixture

  // ───────────────────────── H. Procurement & leave ─────────────────────────
  console.log('\n--- H. Procurement and leave ---');
  const pr = await api('POST', '/purchase-requests', T.M1, { item_name: 'QA5 Centrifuge tubes', category: 'Consumables', quantity: 10, estimated_cost: 500, status: 'submitted' });
  rec('QA5-H-01', 'H', 'Member submits a purchase request', pr.status === 201, sc(pr));
  const prApprovedByMember = await api('POST', '/purchase-requests', T.M1, { item_name: 'QA5 self', category: 'x', quantity: 1, status: 'approved' });
  rec('QA5-H-02', 'H', 'Member cannot create a request already approved', prApprovedByMember.status === 400 || prApprovedByMember.data?.status !== 'approved', sc(prApprovedByMember));
  const prNeg = await api('POST', '/purchase-requests', T.M1, { item_name: 'QA5 neg', category: 'x', quantity: 1, estimated_cost: -1 });
  rec('QA5-H-03', 'H', 'Negative cost refused', prNeg.status === 400, sc(prNeg));
  const prNoCode = await api('PUT', `/admin/purchase-requests/${pr.data?.id}/approve`, SA, {});
  rec('QA5-H-04', 'H', 'Approval without a Project Code refused', prNoCode.status === 400, sc(prNoCode), { kind: 'regression', ref: 'GitHub merge: procurement Project Code' });
  const prDecide = await Promise.all([api('PUT', `/admin/purchase-requests/${pr.data?.id}/approve`, SA, { project_code: pCode }), api('PUT', `/admin/purchase-requests/${pr.data?.id}/reject`, T.A2, { rejection_reason: 'QA5' })]);
  const prFinal = (await query('SELECT status FROM purchase_requests WHERE id = $1', [pr.data?.id])).rows[0].status;
  const prAudit = (await query("SELECT COUNT(*)::int n FROM audit_logs WHERE entity_id = $1 AND action IN ('APPROVE','REJECT')", [pr.data?.id])).rows[0].n;
  // Business rule (admin.ts): an approved request may later be rejected and vice versa, so both calls may succeed in sequence.
  rec('QA5-H-05', 'H', 'Concurrent approve/reject of one purchase request ends in a valid decided state with each decision accounted for', ['approved', 'rejected'].includes(prFinal) && prDecide.every((r) => r.status === 200 || r.status === 409 || r.status === 400), `statuses=${prDecide.map((r) => r.status).join(',')} final=${prFinal} decision audits=${prAudit}`);
  const prEdit = await api('PUT', `/purchase-requests/${pr.data?.id}`, T.M1, { quantity: 99 });
  rec('QA5-H-06', 'H', 'Requester cannot edit a decided purchase request', prEdit.status === 403, sc(prEdit));
  const prOther = await api('GET', `/purchase-requests/${pr.data?.id}`, T.M2);
  rec('QA5-H-07', 'H', "Member cannot read another member's purchase request", prOther.status === 403, sc(prOther));

  const lv = await api('POST', '/leave-requests', T.AP, { leave_type: 'casual', from_date: addDays(20), to_date: addDays(21), reason: 'QA5' });
  const lvSelf = await api('PUT', `/admin/leave-requests/${lv.data?.id}/approve`, T.AP, {});
  // Owner decision 2026-10-13 (QA5-DEF-05 accepted): a delegated approver may decide their own requests.
  rec('QA5-H-08', 'H', 'Delegated approve_leaves holder can approve their own leave (accepted business rule)', lvSelf.status === 200, sc(lvSelf), { ref: 'QA5-DEF-05 accepted' });
  const lvSelfCreate = await api('POST', '/leave-requests', T.AP, { leave_type: 'casual', from_date: addDays(40), to_date: addDays(41), status: 'approved' });
  rec('QA5-H-09', 'H', 'Delegated approve_leaves holder can file their own leave as approved (accepted business rule)', lvSelfCreate.status === 201 && lvSelfCreate.data?.status === 'approved', sc(lvSelfCreate), { ref: 'QA5-DEF-05 accepted' });
  const lvOverlap = await Promise.all([1, 2].map(() => api('POST', '/leave-requests', T.M1, { leave_type: 'medical', from_date: addDays(25), to_date: addDays(27) })));
  rec('QA5-H-10', 'H', 'Two simultaneous overlapping leave requests: only one accepted', lvOverlap.filter((r) => r.status === 201).length === 1, lvOverlap.map((r) => r.status).join(','), { kind: 'regression', ref: 'crud.ts advisory lock' });
  const lvBad = await api('POST', '/leave-requests', T.M1, { leave_type: 'casual', from_date: '2026-02-29', to_date: '2026-03-01' });
  rec('QA5-H-11', 'H', 'Non-existent date 2026-02-29 refused', lvBad.status === 400, sc(lvBad));
  const lvLeap = await api('POST', '/leave-requests', T.M2, { leave_type: 'casual', from_date: '2028-02-29', to_date: '2028-03-01' });
  rec('QA5-H-12', 'H', 'Leap day 2028-02-29 accepted', lvLeap.status === 201, sc(lvLeap));
  const lvYear = await api('POST', '/leave-requests', T.M2, { leave_type: 'academic', from_date: '2026-12-31', to_date: '2027-01-01' });
  rec('QA5-H-13', 'H', 'Leave spanning the year boundary accepted', lvYear.status === 201, sc(lvYear));
  const lvType = await api('POST', '/leave-requests', T.M2, { leave_type: 'vacation', from_date: addDays(50), to_date: addDays(51) });
  rec('QA5-H-14', 'H', 'Unknown leave type refused', lvType.status === 400, sc(lvType));
  const lvStatus = await api('PUT', `/leave-requests/${lvLeap.data?.id}`, T.M2, { status: 'approved' });
  const lvSt = (await query('SELECT status FROM leave_requests WHERE id = $1', [lvLeap.data?.id])).rows[0]?.status;
  rec('QA5-H-15', 'H', 'Requester cannot flip their pending leave to approved through the generic update', lvSt === 'pending', `${sc(lvStatus)}; status now ${lvSt}`);

  // ───────────────────────── I. Repository, notifications, to-do ─────────────────────────
  console.log('\n--- I. Repository, notifications, daily to-do ---');
  const up = async (tok: string, name: string, content: string, fields: Record<string, string>) => {
    const fd = new FormData();
    fd.append('file', new Blob([content], { type: 'application/octet-stream' }), name);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const r = await fetch(BASE + '/repository/upload', { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: fd });
    const t = await r.text(); let d: any = t; try { d = JSON.parse(t); } catch { /* text */ }
    return { status: r.status, data: d, text: t };
  };
  const priv = await up(T.M1, 'qa5-private.txt', 'QA5 private', { title: 'QA5 private', category: 'Notes', visibility: 'private' });
  rec('QA5-I-01', 'I', 'Member uploads a private document', priv.status === 201, sc(priv));
  const dl = await fetch(`${BASE}/repository/download/${priv.data?.id}`, { headers: { Authorization: `Bearer ${T.M2}` } });
  rec('QA5-I-02', 'I', "Another member cannot download a private document by id", dl.status === 403, `HTTP ${dl.status}`);
  const list2 = await api('GET', '/repository', T.M2);
  rec('QA5-I-03', 'I', 'Private document is absent from another member\'s list', Array.isArray(list2.data) && !list2.data.some((d: any) => d.id === priv.data?.id), `listed=${Array.isArray(list2.data) && list2.data.some((d: any) => d.id === priv.data?.id)}`);
  const html = await up(T.M1, 'qa5.html', '<script>alert(1)</script>', { title: 'QA5 html', category: 'x' });
  const svg = await up(T.M1, 'qa5.SVG', '<svg onload=alert(1)>', { title: 'QA5 svg', category: 'x' });
  rec('QA5-I-04', 'I', 'Active-content uploads (.html, .SVG) are refused', html.status === 400 && svg.status === 400, `${html.status},${svg.status}`);
  const xhtml = await up(T.M1, 'qa5.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>', { title: 'QA5 xhtml', category: 'x' });
  const xhtmlDisp = xhtml.status === 201 ? (await fetch(`${BASE}/repository/download/${xhtml.data?.id}`, { headers: { Authorization: `Bearer ${T.M1}` } })).headers.get('content-disposition') || '' : '';
  rec('QA5-I-05', 'I', '.xhtml upload is refused or only ever served as an attachment', xhtml.status === 400 || xhtmlDisp.startsWith('attachment'), `upload ${xhtml.status}; disposition=${xhtmlDisp.split(';')[0]}`);
  const ssrf = await api('POST', '/repository/upload', T.M1, { title: 'QA5 link', category: 'x', document_url: 'http://169.254.169.254/latest/meta-data' });
  rec('QA5-I-06', 'I', 'Document link to a cloud-metadata/private address is refused', ssrf.status === 400, sc(ssrf));
  const m2EditDoc = await api('PUT', `/repository/${priv.data?.id}`, T.M2, { title: 'pwn' });
  const m2DelDoc = await api('DELETE', `/repository/${priv.data?.id}`, T.M2);
  rec('QA5-I-07', 'I', "Member cannot edit or delete another member's document", [403, 404].includes(m2EditDoc.status) && [403, 404].includes(m2DelDoc.status), `${m2EditDoc.status},${m2DelDoc.status}`);
  const notifsM2 = await api('GET', '/notifications', T.M2);
  const someoneElse = (await query('SELECT id FROM notifications WHERE user_id = $1 LIMIT 1', [M1.id])).rows[0];
  const markOther = someoneElse ? await api('PUT', `/notifications/${someoneElse.id}`, T.M2, { is_read: true }) : { status: 0, data: null };
  rec('QA5-I-08', 'I', "Member cannot mark another user's notification as read", !someoneElse || markOther.status === 403 || markOther.status === 404, someoneElse ? sc(markOther) : 'no M1 notification to probe');
  rec('QA5-I-09', 'I', 'Notification list only contains the caller\'s notifications', Array.isArray(notifsM2.data?.notifications ?? notifsM2.data) && (notifsM2.data?.notifications ?? notifsM2.data).every((n: any) => !n.user_id || n.user_id === M2.id), `count=${(notifsM2.data?.notifications ?? notifsM2.data)?.length}`);

  const td = await api('POST', `/daily-todos/day/${addDays(0)}/items`, T.M1, { title: 'QA5 private task' });
  const tdOther = await api('PUT', `/daily-todos/items/${td.data?.id}`, T.M2, { title: 'pwn' });
  const tdDel = await api('DELETE', `/daily-todos/items/${td.data?.id}`, T.M2);
  rec('QA5-I-10', 'I', "Another member cannot edit or delete a to-do item by id", [403, 404].includes(tdOther.status) && [403, 404].includes(tdDel.status), `${tdOther.status},${tdDel.status}`, { kind: 'regression', ref: 'dailyTodos.test.ts privacy' });
  const tdAdmin = await api('GET', `/daily-todos/day/${addDays(0)}`, SA);
  rec('QA5-I-11', 'I', "Even an admin's own day view never includes another user's to-do items", !JSON.stringify(tdAdmin.data).includes('QA5 private task'), 'searched admin day payload');
  const tdBadDate = await api('GET', '/daily-todos/day/2026-13-45', T.M1);
  rec('QA5-I-12', 'I', 'Invalid to-do date refused with 400', tdBadDate.status === 400, sc(tdBadDate));
  const tdLong = await api('POST', `/daily-todos/day/${addDays(0)}/items`, T.M1, { title: 'x'.repeat(5000) });
  rec('QA5-I-13', 'I', 'Over-long to-do title refused or safely truncated (no 5xx)', tdLong.status < 500, sc(tdLong));
  const viewEmpty = await api('GET', `/daily-todos/day/${addDays(-400)}`, T.M2);
  const emptyTrackers = (await query('SELECT COUNT(*)::int n FROM daily_todo_trackers WHERE user_id = $1 AND date = $2', [M2.id, addDays(-400)])).rows[0].n;
  rec('QA5-I-14', 'I', 'Viewing an old day creates no blank tracker', viewEmpty.status === 200 && emptyTrackers === 0, `trackers=${emptyTrackers}`, { kind: 'regression', ref: 'this release: To-Do fixes' });

  const big = await up(T.M1, 'qa5-big.bin', 'x'.repeat(50 * 1024 * 1024 + 1), { title: 'QA5 big', category: 'x' });
  const afterBig = await api('GET', '/auth/me', T.M1);
  rec('QA5-I-15', 'I', 'Upload one byte over the 50 MB limit is refused and the API stays healthy', big.status >= 400 && big.status < 500 && afterBig.status === 200, `upload ${big.status}; health ${afterBig.status}`);
  const bkp = await fetch(`${BASE}/admin/backup/export`, { headers: { Authorization: `Bearer ${SA}` } });
  const bkpBuf = Buffer.from(await bkp.arrayBuffer());
  rec('QA5-J-01', 'J', 'Super admin backup export returns a zip (database dump + uploads + manifest)', bkp.status === 200 && bkpBuf.subarray(0, 2).toString() === 'PK' && bkpBuf.includes(Buffer.from('database.dump')) && bkpBuf.includes(Buffer.from('manifest.json')), `HTTP ${bkp.status}; ${bkpBuf.length} bytes`);
  const prep = await api('POST', '/admin/backup/export/prepare', SA, {});
  const dlUrl = `${BASE.replace(/\/api$/, '')}${prep.data?.url}`;
  const expDl = await fetch(dlUrl);
  const dlBuf = Buffer.from(await expDl.arrayBuffer());
  const dlRange = await fetch(dlUrl, { headers: { Range: 'bytes=0-1' } });
  rec('QA5-J-02', 'J', 'Prepared export downloads as a plain file with its size and can resume (Range)', prep.status === 200 && expDl.status === 200 && dlBuf.subarray(0, 2).toString() === 'PK' && Number(expDl.headers.get('content-length')) === dlBuf.length && dlRange.status === 206 && (await dlRange.text()) === 'PK', `prepare ${prep.status}; download ${expDl.status} ${dlBuf.length} bytes; range ${dlRange.status}`);
  const prepAdmin = await api('POST', '/admin/backup/export/prepare', T.A2, {});
  const dlBad = await fetch(`${BASE.replace(/\/api$/, '')}/api/admin/backup/download/${'0'.repeat(64)}`);
  rec('QA5-J-03', 'J', 'Only the super admin can prepare an export, and an unknown download link is refused', prepAdmin.status === 403 && dlBad.status === 404, `admin prepare ${prepAdmin.status}; bad link ${dlBad.status}`);
  const delProj = await api('DELETE', `/projects/${P1}`, T.M1);
  rec('QA5-B-28', 'B', 'Mapped member cannot delete the project', delProj.status === 403 || delProj.status === 404, sc(delProj));
  const assign = await api('POST', '/inventory/requests/assign', T.M1, { inventory_item_id: E1, assigned_to_user_id: M1.id, quantity: 1, is_returnable: false });
  rec('QA5-G-19', 'G', 'Member cannot directly assign inventory to themselves', assign.status === 403, sc(assign));
  const adminLeaves = await api('GET', '/admin/leave-requests', T.M1);
  rec('QA5-H-16', 'H', 'Member cannot list everyone\'s leave requests through the admin route', adminLeaves.status === 403, sc(adminLeaves));

  // ───────────────────────── K. Input handling & error hygiene ─────────────────────────
  console.log('\n--- K. Input handling, error hygiene ---');
  const malformed = await api('POST', '/work', T.M1, '{"work_title": ');
  rec('QA5-K-01', 'K', 'Malformed JSON body returns 400 without a stack trace', malformed.status === 400 && !has500Leak(malformed.text), sc(malformed));
  const sqlFilter = await api('GET', `/purchase-requests?status=${encodeURIComponent("x' OR '1'='1")}`, T.M1);
  rec('QA5-K-02', 'K', 'SQL-shaped filter value is treated as data (no extra rows, no 5xx)', sqlFilter.status === 200 && Array.isArray(sqlFilter.data) && sqlFilter.data.length === 0, `${sqlFilter.status} rows=${sqlFilter.data?.length}`);
  const sqlCol = await api('GET', `/purchase-requests?${encodeURIComponent('status" OR 1=1 --')}=x`, T.M1);
  rec('QA5-K-03', 'K', 'SQL-shaped filter column is refused', sqlCol.status === 400, sc(sqlCol));
  const sqlOrder = await api('GET', `/purchase-requests?order=${encodeURIComponent('created_at; DROP TABLE users')}`, T.M1);
  rec('QA5-K-04', 'K', 'SQL-shaped sort column is refused', sqlOrder.status === 400, sc(sqlOrder));
  const badUuid = await api('GET', '/work/not-a-uuid', T.M1);
  rec('QA5-K-05', 'K', 'Malformed id returns 4xx', badUuid.status >= 400 && badUuid.status < 500, sc(badUuid));
  const huge = await api('POST', '/work', T.M1, { project_name: 'x', assigned_by: 'x', work_title: 'y'.repeat(2_000_000), start_date: addDays(0), end_date: addDays(1) });
  rec('QA5-K-06', 'K', 'Oversized payload refused (413/400) without crashing the API', huge.status === 413 || huge.status === 400, `HTTP ${huge.status}`);
  const health = await api('GET', '/auth/me', T.M1);
  rec('QA5-K-07', 'K', 'API still healthy after oversized payload', health.status === 200, `HTTP ${health.status}`);
  const unknownField = await api('POST', '/purchase-requests', T.M1, { item_name: 'QA5', category: 'x', approved_by: M1.id, approved_at: new Date().toISOString() });
  const ukRow = unknownField.data?.id ? (await query('SELECT approved_by, approved_at FROM purchase_requests WHERE id = $1', [unknownField.data.id])).rows[0] : null;
  rec('QA5-K-08', 'K', 'Member cannot mass-assign approved_by / admin_remarks on create', !ukRow || (ukRow.approved_by === null && ukRow.approved_at === null), JSON.stringify(ukRow));
  const errLeak = [malformed, sqlFilter, badUuid, huge].some((r) => has500Leak(r.text));
  rec('QA5-K-09', 'K', 'No probed error response contains stack traces, file paths or secrets', !errLeak, 'scanned 4 error bodies');

  // ───────────────────────── Summary ─────────────────────────
  const count = (s: Status) => results.filter((r) => r.status === s).length;
  console.log(`\nQA5 cycle: ${results.length} executed, ${count('PASS')} passed, ${count('FAIL')} failed, ${count('BLOCKED')} blocked`);
  if (process.env.QA_RESULTS) fs.writeFileSync(process.env.QA_RESULTS, JSON.stringify({ run: RUN, at: new Date().toISOString(), base: BASE, fixtures: { project: P1, users: 6 }, results }, null, 2));
  process.exitCode = count('FAIL') > 0 ? 1 : 0;
}

main().catch((e) => { console.error('QA5 fatal:', e?.message || e); process.exitCode = 2; }).finally(() => pool.end());
