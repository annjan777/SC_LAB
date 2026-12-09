import { query } from '../config/database.js';
import { getEmailConfig } from '../utils/email.js';
import { adminIds, allowedRecipients, queueEmails, emailLayout, esc, startEmailQueue } from './emailNotificationService.js';

// Monday 11:00 Asia/Kolkata. IST is UTC+5:30 all year (no daylight saving), so a fixed offset is exact.
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DIGEST_HOUR_IST = 11;

/** Start (UTC instant) of the Monday 11:00 IST slot of the IST week containing `now`, plus that Monday's date. */
function weekSlot(now: Date): { slot: number; monday: string } {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const sinceMonday = (ist.getUTCDay() + 6) % 7;
  const mondayIstMidnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - sinceMonday);
  return {
    slot: mondayIstMidnight + DIGEST_HOUR_IST * 3600_000 - IST_OFFSET_MS,
    monday: new Date(mondayIstMidnight).toISOString().slice(0, 10),
  };
}

/** The next Monday 11:00 IST strictly after `now`. */
export function nextDigestAt(now: Date): Date {
  const { slot } = weekSlot(now);
  return new Date(now.getTime() < slot ? slot : slot + 7 * DAY_MS);
}

/** True from Monday 11:00 IST until the end of that Monday (IST): used to catch up after a restart. */
export function isDigestDue(now: Date): boolean {
  const { slot } = weekSlot(now);
  return now.getTime() >= slot && now.getTime() < slot + 13 * 3600_000;
}

/** The IST date of the Monday of `now`'s week; the digest is recorded once per person per this key. */
export const digestWeekKey = (now: Date) => weekSlot(now).monday;

interface Section { title: string; items: string[] }

/**
 * Builds and queues one digest per person for the week of `now`. People with nothing to report
 * are skipped; email_digest_log makes a second run for the same week send nothing.
 */
// Same "done" rule as the dashboard (routes/dashboard.ts WORK_ROWS_SQL): admin-approved, or latest progress update completed.
const WORK_STILL_OPEN = `LOWER(COALESCE(aw.admin_status, 'pending')) NOT IN ('completed','approved','rejected')
  AND COALESCE((SELECT pu.status FROM progress_updates pu WHERE pu.work_id = aw.id
                ORDER BY pu.update_date DESC, pu.created_at DESC LIMIT 1), '') <> 'completed'`;

export async function runWeeklyDigest(now: Date = new Date()): Promise<{ week: string; queued: number }> {
  const week = digestWeekKey(now);
  const todayIst = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const sections = new Map<string, Section[]>();
  const add = (uid: string, s: Section) => { if (s.items.length) (sections.get(uid) || sections.set(uid, []).get(uid)!).push(s); };

  const [prs, works, milestones, pendingPr, pendingLeave, admins] = await Promise.all([
    query(
      `SELECT requested_by, item_name, status FROM purchase_requests
       WHERE status IN ('approved','rejected','ordered','received') AND updated_at >= $1 AND updated_at <= $2
       ORDER BY updated_at`, [since, now]),
    query(
      `SELECT aw.user_id, aw.issue_key, aw.work_title, aw.end_date::text AS due, up.full_name
       FROM assigned_works aw JOIN user_profiles up ON up.id = aw.user_id AND COALESCE(up.is_active, true)
       WHERE aw.end_date < $1::date AND ${WORK_STILL_OPEN}
       ORDER BY aw.end_date`, [todayIst]),
    query(
      `SELECT aw.user_id, aw.issue_key, aw.work_title, m.title, m.target_date::text AS due, up.full_name
       FROM work_milestones m JOIN assigned_works aw ON aw.id = m.work_id
       JOIN user_profiles up ON up.id = aw.user_id AND COALESCE(up.is_active, true)
       WHERE m.target_date < $1::date AND m.status <> 'completed' AND ${WORK_STILL_OPEN}
       ORDER BY m.target_date`, [todayIst]),
    query(
      `SELECT pr.item_name, up.full_name FROM purchase_requests pr LEFT JOIN user_profiles up ON up.id = pr.requested_by
       WHERE pr.status = 'submitted' ORDER BY pr.created_at`),
    query(
      `SELECT lr.leave_type, lr.from_date::text AS from_date, lr.to_date::text AS to_date, up.full_name
       FROM leave_requests lr LEFT JOIN user_profiles up ON up.id = lr.requested_by
       WHERE lr.status = 'pending' ORDER BY lr.from_date`),
    adminIds(),
  ]);

  const byUser = (list: any[], fmt: (r: any) => string) => {
    const m = new Map<string, string[]>();
    for (const r of list) if (r.user_id || r.requested_by) {
      const k = r.user_id || r.requested_by;
      (m.get(k) || m.set(k, []).get(k)!).push(fmt(r));
    }
    return m;
  };
  const workLine = (r: any) => `${r.issue_key ? `[${r.issue_key}] ` : ''}${r.work_title} (due ${r.due})`;
  const msLine = (r: any) => `Milestone "${r.title}" of ${r.issue_key ? `[${r.issue_key}] ` : ''}${r.work_title} (due ${r.due})`;

  // Each section only goes to people whose settings allow that kind of email (the shared check).
  const allowed = async (type: string, ids: Iterable<string>) =>
    new Set((await allowedRecipients(type, { userIds: [...new Set(ids)] })).map(r => r.id!));

  const prByUser = byUser(prs.rows, r => `${r.item_name}: ${r.status}`);
  for (const uid of await allowed('purchase_status', prByUser.keys())) {
    add(uid, { title: 'Your purchase requests updated this week', items: prByUser.get(uid)! });
  }

  const overdueByUser = byUser([...works.rows, ...milestones.rows], r => (r.title ? msLine(r) : workLine(r)));
  const overdueAll = [...works.rows.map(r => `${r.full_name || 'Unassigned'}: ${workLine(r)}`),
    ...milestones.rows.map(r => `${r.full_name || 'Unassigned'}: ${msLine(r)}`)];
  const overdueOk = await allowed('work_overdue', [...overdueByUser.keys(), ...admins]);
  for (const [uid, items] of overdueByUser) if (overdueOk.has(uid)) add(uid, { title: 'Your work past its due date', items });

  const pending = [
    ...pendingPr.rows.map(r => `Purchase: ${r.item_name} (${r.full_name || 'someone'})`),
    ...pendingLeave.rows.map(r => `Leave: ${r.full_name || 'someone'}, ${r.leave_type}, ${r.from_date} to ${r.to_date}`),
  ];
  const approvalsOk = await allowed('approvals_pending', admins);
  for (const uid of admins) {
    if (approvalsOk.has(uid)) add(uid, { title: 'Approvals still pending', items: pending });
    if (overdueOk.has(uid)) add(uid, { title: `Overdue across the lab (${overdueAll.length})`, items: overdueAll.slice(0, 50) });
  }

  if (!sections.size) return { week, queued: 0 };
  // Claim (person, week) first: only people not already sent this week come back.
  const claimed = await query(
    `INSERT INTO email_digest_log (user_id, week_start) SELECT unnest($1::uuid[]), $2::date
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [[...sections.keys()], week]
  );
  const ids = claimed.rows.map((r: any) => r.user_id);
  if (!ids.length) return { week, queued: 0 };

  const url = getEmailConfig().appUrl;
  const queued = await queueEmails('digest', { userIds: ids }, (r) => {
    const secs = sections.get(r.id!)!;
    return {
      subject: `Your SC Lab week (${week})`,
      text: `Hi ${r.full_name},\n\n` + secs.map(s => `${s.title}\n${s.items.map(i => `- ${i}`).join('\n')}`).join('\n\n') + `\n\n${url}`,
      html: emailLayout(`Your SC Lab week`, `<p>Hi ${esc(r.full_name)}, here is what needs your attention this week.</p>` +
        secs.map(s => `<h3 style="margin:18px 0 6px;font-size:15px;">${esc(s.title)}</h3><ul style="margin:0;padding-left:20px;">${s.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join(''),
        [{ label: 'Open SC Lab', url }]),
    };
  });
  console.log(`[DIGEST] week ${week}: queued ${queued} digest email(s)`);
  return { week, queued };
}

let digestTimer: NodeJS.Timeout | null = null;

/**
 * Starts the email sender and schedules the Monday 11:00 IST digest
 * (also runs it on boot if the server was down at 11:00 that Monday).
 */
export function startNotificationEmailJobs(): void {
  startEmailQueue();
  const run = () => runWeeklyDigest().catch(err => console.error('[DIGEST ERROR]', err.message));
  if (isDigestDue(new Date())) run();
  const schedule = () => {
    // setTimeout caps at ~24.8 days; a week is well within that.
    const wait = nextDigestAt(new Date()).getTime() - Date.now();
    console.log(`[DIGEST] next Monday digest in ${Math.round(wait / 3600_000)}h`);
    digestTimer = setTimeout(async () => { await run(); schedule(); }, wait);
  };
  if (digestTimer) clearTimeout(digestTimer);
  schedule();
}
