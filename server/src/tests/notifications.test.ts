// Phase 3/4: notification emails, settings, Monday digest, approve/reject leave from email.
// Uses a captured transport and a local SMTP catcher on a random port: no real email is ever sent.
import net from 'net';
import crypto from 'crypto';
import { query } from '../config/database.js';
import { ensureNotificationsSchema } from '../scripts/ensureNotificationsSchema.js';
import {
  canEditEmailSettings, saveEmailSettings, queueEmails, processEmailQueue, setEmailTransport, emailQueueOptions,
} from '../services/emailNotificationService.js';
import {
  onRequestSaved, lookupLeaveDecision, confirmLeaveDecision, decideLeaveRequest, notifyWorkAssigned, DecisionError,
} from '../services/notificationEventsService.js';
import { nextDigestAt, digestWeekKey, isDigestDue, runWeeklyDigest } from '../services/weeklyDigestService.js';
import { sendPasswordResetLinkEmail } from '../utils/email.js';

let passed = 0;
let failed = 0;
function check(cond: any, label: string) {
  if (cond) { passed++; console.log(`✅ [PASS] ${label}`); } else { failed++; console.log(`❌ [FAIL] ${label}`); }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const sent: any[] = [];
let failSends = false;
setEmailTransport({ sendMail: async (m: any) => { if (failSends) throw new Error('simulated SMTP outage'); sent.push(m); } });
emailQueueOptions.gapMs = 0;
emailQueueOptions.backoffMs = [0, 0];

async function drain() {
  for (let i = 0; i < 200; i++) {
    await processEmailQueue();
    const r = await query(`SELECT COUNT(*)::int AS n FROM email_log WHERE status = 'queued' AND next_attempt_at <= now()`);
    if (r.rows[0].n === 0) { await sleep(30); await processEmailQueue(); return; }
    await sleep(20);
  }
}
const mailsTo = (email: string) => sent.filter(m => m.to === email);

async function expectError(p: Promise<any>, status: number): Promise<boolean> {
  try { await p; return false; } catch (e: any) { return e instanceof DecisionError && e.status === status; }
}

const tag = crypto.randomBytes(4).toString('hex');
const users: Record<string, { id: string; email: string; user_role: string }> = {};
async function makeUser(key: string, role: string) {
  const email = `notif-${key}-${tag}@example.test`;
  const u = await query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [email]);
  await query(
    `INSERT INTO user_profiles (id, full_name, email, user_role, is_active) VALUES ($1, $2, $3, $4, true)`,
    [u.rows[0].id, `Test ${key}`, email, role]
  );
  users[key] = { id: u.rows[0].id, email, user_role: role };
}

// Minimal SMTP catcher (no TLS, accepts any AUTH) to prove the password-reset email bypasses settings.
function startSmtpCatcher(): Promise<{ port: number; messages: string[]; close: () => void }> {
  const messages: string[] = [];
  const server = net.createServer(sock => {
    let data = false; let buf = '';
    sock.write('220 catcher\r\n');
    sock.on('data', chunk => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        if (data) {
          if (line === '.') { data = false; sock.write('250 ok\r\n'); } else messages[messages.length - 1] += line + '\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-catcher\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd === 'AUTH') sock.write('235 ok\r\n');
        else if (cmd === 'DATA') { data = true; messages.push(''); sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
  });
  return new Promise(res => server.listen(0, '127.0.0.1', () =>
    res({ port: (server.address() as any).port, messages, close: () => server.close() })));
}

async function main() {
  console.log('====================================================');
  console.log('   NOTIFICATION EMAILS / DIGEST / LEAVE-BY-EMAIL    ');
  console.log('====================================================');
  await ensureNotificationsSchema();
  const firstLogId = (await query('SELECT COALESCE(MAX(id), 0)::bigint AS id FROM email_log')).rows[0].id;
  await makeUser('super', 'super_admin');
  await makeUser('admin1', 'admin');
  await makeUser('admin2', 'admin');
  await makeUser('member', 'user');
  await makeUser('member2', 'user');
  const { super: sup, admin1, admin2, member, member2 } = users;
  await drain(); sent.length = 0;

  // 0. Master switch: new notification emails are dropped (not stored up) until EMAIL_NOTIFICATIONS_ENABLED=true;
  //    broadcasts and reminders, which sent before this feature, are unaffected.
  delete process.env.EMAIL_NOTIFICATIONS_ENABLED;
  check(await queueEmails('leave_new', { userIds: [admin1.id] }, () => ({ subject: 's', text: 't', html: 'h' })) === 0,
    'switch off: new notification email is not queued');
  check(await queueEmails('reminders', { userIds: [admin1.id] }, () => ({ subject: 's', text: 't', html: 'h' })) === 1,
    'switch off: reminders still queue');
  await drain(); sent.length = 0;
  process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true';

  // 1. Settings permissions matrix
  const boot = { id: '00000000-0000-0000-0000-000000000001', user_role: 'admin' };
  const matrix: Array<[any, any, boolean, string]> = [
    [sup, admin1, true, 'super admin → admin'],
    [sup, member, true, 'super admin → user'],
    [boot, sup, true, 'bootstrap super admin → super admin'],
    [sup, sup, false, 'super admin → self'],
    [admin1, member, true, 'admin → user'],
    [admin1, admin2, false, 'admin → other admin'],
    [admin1, sup, false, 'admin → super admin'],
    [admin1, admin1, false, 'admin → self'],
    [member, member2, false, 'user → other user'],
    [member, member, false, 'user → self'],
  ];
  for (const [a, t, want, label] of matrix) check(canEditEmailSettings(a, t) === want, `Settings permission: ${label} = ${want}`);

  // 2. New leave application → bell + email with valid Approve/Reject links to each admin
  const lr = (await query(
    `INSERT INTO leave_requests (leave_type, from_date, to_date, reason, requested_by)
     VALUES ('casual', '2099-01-05', '2099-01-06', 'Family function', $1) RETURNING *`, [member.id])).rows[0];
  await onRequestSaved('leave_requests', lr, null);
  await drain();
  const bellAdmins = await query(
    `SELECT user_id FROM notifications WHERE related_entity_id = $1 AND title = 'New Leave Application'`, [lr.id]);
  check(bellAdmins.rows.some((r: any) => r.user_id === admin1.id) && bellAdmins.rows.some((r: any) => r.user_id === sup.id),
    'New leave: admins and super admins get a bell notification');
  const leaveMail = mailsTo(admin1.email)[0];
  check(leaveMail && /Family function/.test(leaveMail.html) && /Casual/.test(leaveMail.text), 'New leave: admin email shows type and reason');
  const tokens = [...String(leaveMail?.html || '').matchAll(/\/leave-decision\?token=([A-Za-z0-9_-]+)/g)].map(m => m[1]);
  check(tokens.length === 2 && tokens[0] !== tokens[1], 'New leave: email has two distinct decision links');
  const [approveTok, rejectTok] = tokens;
  const a1 = { id: admin1.id, user_role: 'admin', permissions: new Set(['approve_leaves']) };
  const a2 = { id: admin2.id, user_role: 'admin', permissions: new Set(['approve_leaves']) };
  const look = await lookupLeaveDecision(approveTok, a1);
  check(look.action === 'approve' && look.usable && look.leave.applicant_name === 'Test member', 'Link opens: approve action, pending, applicant shown');
  check((await lookupLeaveDecision(rejectTok, a1)).action === 'reject', 'Second link is the reject action');

  // 3. Token: wrong user, no permission, garbage, expired, reject needs reason, reuse
  check(await expectError(lookupLeaveDecision(approveTok, a2), 403), 'Token rejected for a different admin (forwarded email)');
  check(await expectError(confirmLeaveDecision(approveTok, a2, ''), 403), 'Decision refused for a different admin');
  check(await expectError(confirmLeaveDecision(approveTok, { ...a1, permissions: new Set() }, ''), 403), 'Decision refused without approve_leaves');
  check(await expectError(lookupLeaveDecision('x'.repeat(43), a1), 404), 'Unknown token refused');
  check(await expectError(confirmLeaveDecision(rejectTok, a1, '  '), 400), 'Reject without a reason refused');
  await query(`UPDATE leave_decision_tokens SET expires_at = now() - interval '1 second' WHERE leave_request_id = $1 AND action = 'reject' AND admin_id = $2`, [lr.id, admin1.id]);
  check(await expectError(confirmLeaveDecision(rejectTok, a1, 'Busy week'), 410), 'Expired token refused');
  check((await query('SELECT status FROM leave_requests WHERE id = $1', [lr.id])).rows[0].status === 'pending', 'Refused attempts changed nothing');

  // 4. Approve from email: same fields as in-app, bell + email to applicant
  sent.length = 0;
  const done = await confirmLeaveDecision(approveTok, a1, 'Enjoy');
  await drain();
  const row = (await query('SELECT * FROM leave_requests WHERE id = $1', [lr.id])).rows[0];
  check(done.decided && row.status === 'approved' && row.approved_by === admin1.id && row.approved_at && row.admin_remarks === 'Enjoy',
    'Email approval saved status, approved_by, approved_at, admin_remarks');
  check((await query(`SELECT 1 FROM notifications WHERE user_id = $1 AND related_entity_id = $2 AND title = 'Leave Request Approved'`, [member.id, lr.id])).rows.length === 1,
    'Applicant got the bell notification');
  check(mailsTo(member.email).some(m => /approved/.test(m.subject)), 'Applicant got the "leave approved" email');
  const again = await confirmLeaveDecision(approveTok, a1, '');
  check(!again.decided && again.leave.decided_by_name === 'Test admin1' && again.leave.approved_at, 'Reused link: shows who decided and when, changes nothing');
  const look2 = await lookupLeaveDecision(approveTok, a1);
  check(!look2.usable && look2.reason === 'decided', 'Decided leave: page is read-only');

  // 5. Single use while still pending; in-app path is the same function
  const lr2 = (await query(
    `INSERT INTO leave_requests (leave_type, from_date, to_date, reason, requested_by)
     VALUES ('medical', '2099-02-01', '2099-02-01', 'Checkup', $1) RETURNING *`, [member2.id])).rows[0];
  await onRequestSaved('leave_requests', lr2, null);
  await drain();
  const toks2 = [...String(mailsTo(admin2.email).find(m => /Checkup/.test(m.html))?.html || '').matchAll(/token=([A-Za-z0-9_-]+)/g)].map(m => m[1]);
  await query(`UPDATE leave_decision_tokens SET used_at = now() WHERE admin_id = $1 AND leave_request_id = $2 AND action = 'approve'`, [admin2.id, lr2.id]);
  check(await expectError(confirmLeaveDecision(toks2[0], a2, ''), 410), 'Used token refused while leave still pending');
  await saveEmailSettings(member2.id, { leave_decision: false }, sup.id);
  sent.length = 0;
  const inApp = await decideLeaveRequest(lr2.id, admin2.id, 'reject', 'Clash with audit');
  await drain();
  check(inApp?.status === 'rejected' && inApp.admin_remarks === 'Clash with audit' && inApp.approved_by === admin2.id, 'In-app reject sets the same fields');
  check(mailsTo(member2.email).length === 0, 'Settings off (leave decision): no email');
  check((await query(`SELECT 1 FROM notifications WHERE user_id = $1 AND related_entity_id = $2 AND title = 'Leave Request Rejected'`, [member2.id, lr2.id])).rows.length === 1,
    'Settings off: bell notification still created');

  // 6. "No emails at all" and the always-sent password reset
  await saveEmailSettings(member.id, { all_off: true }, sup.id);
  sent.length = 0;
  const workId = crypto.randomUUID();
  await notifyWorkAssigned({ id: workId, user_id: member.id, work_title: 'Calibrate XRD', issue_key: 'T-1' }, admin1.id);
  await drain();
  check(mailsTo(member.email).length === 0, 'All emails off: work assignment email not sent');
  check((await query(`SELECT 1 FROM notifications WHERE user_id = $1 AND related_entity_id = $2`, [member.id, workId])).rows.length === 1,
    'All emails off: bell still gets the work assignment');
  const catcher = await startSmtpCatcher();
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(catcher.port), SMTP_USER: 'test', SMTP_PASS: 'test' });
  const reset = await sendPasswordResetLinkEmail(member.email, 'Test member', 'https://example.test/reset');
  catcher.close();
  check(reset.success && catcher.messages.some(m => m.includes(member.email)), 'Password reset email is sent even with all emails off');
  await saveEmailSettings(member.id, { all_off: false }, sup.id);
  sent.length = 0;
  await notifyWorkAssigned({ id: crypto.randomUUID(), user_id: member.id, work_title: 'Calibrate XRD', issue_key: 'T-1' }, admin1.id);
  await drain();
  check(mailsTo(member.email).some(m => /Calibrate XRD/.test(m.subject)), 'Work assignment email sent when allowed');
  const logRow = (await query(`SELECT * FROM email_log WHERE recipient_user_id = $1 AND type = 'work_assigned' ORDER BY id DESC LIMIT 1`, [member.id])).rows[0];
  check(logRow?.status === 'sent' && logRow.attempts === 1 && logRow.sent_at, 'email_log records the send');

  // 7. Digest timing (UTC clock → Monday 11:00 IST = Monday 05:30 UTC)
  const iso = (d: Date) => d.toISOString();
  check(iso(nextDigestAt(new Date('2026-12-07T05:29:00Z'))) === '2026-12-07T05:30:00.000Z', 'Digest: Monday 10:59 IST → same day 11:00 IST');
  check(iso(nextDigestAt(new Date('2026-12-07T05:30:00Z'))) === '2026-12-14T05:30:00.000Z', 'Digest: exactly 11:00 IST → next Monday');
  check(iso(nextDigestAt(new Date('2026-12-06T19:00:00Z'))) === '2026-12-07T05:30:00.000Z', 'Digest: Sunday night UTC (already Monday IST) → that Monday');
  check(iso(nextDigestAt(new Date('2026-12-10T12:00:00Z'))) === '2026-12-14T05:30:00.000Z', 'Digest: Thursday → next Monday');
  check(digestWeekKey(new Date('2026-12-06T18:31:00Z')) === '2026-12-07' && digestWeekKey(new Date('2026-12-06T18:29:00Z')) === '2026-11-30',
    'Digest: week key follows the IST date, not the UTC date');
  check(isDigestDue(new Date('2026-12-07T06:00:00Z')) && !isDigestDue(new Date('2026-12-07T05:00:00Z')) && !isDigestDue(new Date('2026-12-08T06:00:00Z')),
    'Digest: catch-up window is Monday from 11:00 IST');

  // 8. Digest content + never double-sends
  const digestNow = new Date('2099-03-02T06:00:00Z'); // a Monday, 11:30 IST
  await query(`DELETE FROM email_digest_log WHERE week_start = '2099-03-02'`);
  const pr = (await query(
    `INSERT INTO purchase_requests (item_name, category, quantity, status, requested_by) VALUES ('Pipette tips', 'Consumables', 2, 'submitted', $1) RETURNING id`,
    [member2.id])).rows[0];
  const work = (await query(
    `INSERT INTO assigned_works (user_id, project_name, work_title, assigned_by, start_date, end_date) VALUES ($1, 'Test', 'Write report ${tag}', 'Test admin1', '2099-01-01', '2099-02-01') RETURNING id`,
    [member.id])).rows[0];
  sent.length = 0;
  const d1 = await runWeeklyDigest(digestNow);
  await drain();
  const memberDigest = mailsTo(member.email).find(m => /SC Lab week/.test(m.subject));
  const adminDigest = mailsTo(admin1.email).find(m => /SC Lab week/.test(m.subject));
  check(d1.week === '2099-03-02' && memberDigest && memberDigest.text.includes(`Write report ${tag}`), 'Digest: assignee gets their overdue work');
  check(adminDigest && adminDigest.text.includes('Pipette tips') && adminDigest.text.includes(`Write report ${tag}`), 'Digest: admin gets pending approvals and overdue summary');
  check(!mailsTo(member2.email).some(m => /SC Lab week/.test(m.subject)), 'Digest: person with nothing to report is skipped');
  sent.length = 0;
  const d2 = await runWeeklyDigest(new Date('2099-03-02T09:00:00Z'));
  await drain();
  check(d2.queued === 0 && !sent.some(m => /SC Lab week/.test(m.subject)), 'Digest: second run in the same week sends nothing');

  // 9. Retry 3 times, then super admins are told in-app
  failSends = true;
  await queueEmails('work_assigned', { userIds: [member.id] }, () => ({ subject: `Retry test ${tag}`, text: 't', html: 't' }));
  await drain();
  failSends = false;
  const failedRow = (await query(`SELECT * FROM email_log WHERE subject = $1`, [`Retry test ${tag}`])).rows[0];
  check(failedRow?.status === 'failed' && failedRow.attempts === 3 && /simulated/.test(failedRow.error), 'Failing email: 3 attempts then marked failed');
  check((await query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'An email could not be sent' AND message LIKE $2`, [sup.id, `%Retry test ${tag}%`])).rows.length === 1,
    'Failing email: super admin gets an in-app notification');

  // Cleanup
  const ids = Object.values(users).map(u => u.id);
  await query(`DELETE FROM email_digest_log WHERE week_start = '2099-03-02'`);
  await query(`DELETE FROM assigned_works WHERE id = $1`, [work.id]);
  await query(`DELETE FROM purchase_requests WHERE id = $1`, [pr.id]);
  await query(`DELETE FROM leave_requests WHERE requested_by = ANY($1::uuid[])`, [ids]);
  await query(`DELETE FROM email_log WHERE id > $1`, [firstLogId]);
  await query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[]) OR related_entity_id = ANY($2::uuid[])`, [ids, [lr.id, lr2.id, pr.id]]);
  await query(`DELETE FROM audit_logs WHERE performed_by = ANY($1::uuid[])`, [ids]).catch(() => {});
  await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
