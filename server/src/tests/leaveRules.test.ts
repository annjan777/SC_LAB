/**
 * Casual leave notice rule (needs the API running; PORT picks it, default 3001):
 * members apply for casual leave at least one day before it starts (India date); medical and academic
 * have no limit; approvers (approve_leaves) can record a late casual leave.
 * Seeds its own users (@leaverules.test) and removes them and their leave rows at the end.
 */
import jwt from 'jsonwebtoken';
import { query, pool } from '../config/database.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-production';
const BASE = `http://localhost:${process.env.PORT || 3001}`;
let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) { passed++; console.log(`✅ [PASS] ${name}`); } else { failed++; console.log(`❌ [FAIL] ${name} ${detail}`); }
};

async function seedUser(key: string, roleName: string) {
  const email = `${key}@leaverules.test`;
  let id = (await query('SELECT id FROM users WHERE email = $1', [email])).rows[0]?.id;
  if (!id) id = (await query("INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id", [email])).rows[0].id;
  const rid = (await query('SELECT id FROM roles WHERE name = $1', [roleName])).rows[0]?.id ?? null;
  await query(
    `INSERT INTO user_profiles (id, full_name, email, user_role, role_id, is_active) VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (id) DO UPDATE SET user_role = EXCLUDED.user_role, role_id = EXCLUDED.role_id, is_active = true`,
    [id, `LeaveRules ${key}`, email, roleName, rid]
  );
  await query('DELETE FROM leave_requests WHERE requested_by = $1', [id]);
  return { id, token: jwt.sign({ userId: id, email }, JWT_SECRET, { expiresIn: '1h' }) };
}

async function apply(u: { token: string }, leave_type: string, from: string, to = from) {
  const res = await fetch(`${BASE}/api/leave-requests`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ leave_type, from_date: from, to_date: to, reason: 'leave rules test' }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const istDay = (offsetDays: number) => new Date(Date.now() + (5.5 + 24 * offsetDays) * 3600_000).toISOString().slice(0, 10);

async function main() {
  const member = await seedUser('member', 'user');
  const admin = await seedUser('admin', 'admin');
  try {
    const today = await apply(member, 'casual', istDay(0));
    check('member: casual leave starting today is refused', today.status === 400 && /one day before/.test(today.json?.error || ''), JSON.stringify(today));
    const past = await apply(member, 'casual', istDay(-3));
    check('member: casual leave in the past is refused', past.status === 400, JSON.stringify(past));
    const tomorrow = await apply(member, 'casual', istDay(1));
    check('member: casual leave from tomorrow is accepted', tomorrow.status === 201 || tomorrow.status === 200, JSON.stringify(tomorrow));
    const medical = await apply(member, 'medical', istDay(-2));
    check('member: medical leave after the fact is accepted', medical.status === 201 || medical.status === 200, JSON.stringify(medical));
    const academic = await apply(member, 'academic', istDay(0));
    check('member: academic leave today is accepted', academic.status === 201 || academic.status === 200, JSON.stringify(academic));
    const adminLate = await apply(admin, 'casual', istDay(0));
    check('approver: can record a casual leave starting today', adminLate.status === 201 || adminLate.status === 200, JSON.stringify(adminLate));
  } finally {
    await query('DELETE FROM leave_requests WHERE requested_by = ANY($1)', [[member.id, admin.id]]);
    // the test people too, so they never show up in Manage Users (audit rows here are only this test's own)
    await query('DELETE FROM audit_logs WHERE performed_by = ANY($1)', [[member.id, admin.id]]);
    await query('DELETE FROM user_profiles WHERE id = ANY($1)', [[member.id, admin.id]]);
    await query("DELETE FROM users WHERE email LIKE '%@leaverules.test'");
    await pool.end();
  }
  console.log(`Leave rules: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
