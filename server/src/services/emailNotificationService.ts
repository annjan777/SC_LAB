import { query } from '../config/database.js';
import { createNotification } from './notificationService.js';
import { getEmailConfig, getTransporter } from '../utils/email.js';

// Email types a person can switch off. Password-reset, temporary-password and new-account
// emails are not queued here and are always sent.
export const EMAIL_TYPES = {
  purchase_new: 'New purchase requests (admins)',
  purchase_status: 'My purchase request updates (Monday digest)',
  leave_new: 'New leave applications (admins)',
  leave_decision: 'My leave approved or rejected',
  work_assigned: 'Work assigned to me',
  work_overdue: 'Overdue work and milestones (Monday digest)',
  approvals_pending: 'Approvals still pending (admins, Monday digest)',
  admin_broadcast: 'Admin broadcasts',
  reminders: 'Reminders (skills, equipment returns)',
} as const;
export type EmailType = keyof typeof EMAIL_TYPES;
export type EmailSettings = Record<EmailType, boolean> & { all_off: boolean };

export const BOOTSTRAP_SUPER_ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const SUPER_ROLES = ['super_admin', 'superadmin'];

export function roleLevel(u: { id: string; user_role?: string | null }): 'super' | 'admin' | 'user' {
  const r = String(u.user_role || '').toLowerCase();
  if (u.id === BOOTSTRAP_SUPER_ADMIN_ID || SUPER_ROLES.includes(r)) return 'super';
  return r === 'admin' ? 'admin' : 'user';
}

/** Super admins: anyone else's. Admins: only non-admin users'. Nobody: their own. */
export function canEditEmailSettings(actor: { id: string; user_role?: string | null }, target: { id: string; user_role?: string | null }): boolean {
  if (actor.id === target.id) return false;
  const level = roleLevel(actor);
  if (level === 'super') return true;
  return level === 'admin' && roleLevel(target) === 'user';
}

export function normalizeSettings(raw: any): EmailSettings {
  const s: any = { all_off: raw?.all_off === true };
  for (const k of Object.keys(EMAIL_TYPES)) s[k] = raw?.[k] !== false;
  return s;
}

export async function getEmailSettings(userId: string): Promise<EmailSettings> {
  const r = await query('SELECT settings FROM user_email_settings WHERE user_id = $1', [userId]);
  return normalizeSettings(r.rows[0]?.settings);
}

export async function saveEmailSettings(userId: string, input: any, actorId: string): Promise<EmailSettings> {
  const merged = normalizeSettings({ ...(await getEmailSettings(userId)), ...pickBooleans(input) });
  await query(
    `INSERT INTO user_email_settings (user_id, settings, updated_by, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [userId, JSON.stringify(merged), actorId]
  );
  return merged;
}

function pickBooleans(input: any): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const k of ['all_off', ...Object.keys(EMAIL_TYPES)]) {
    if (typeof input?.[k] === 'boolean') out[k] = input[k];
  }
  return out;
}

interface Recipient { id: string | null; email: string; full_name: string }

/**
 * THE settings check: every notification email path goes through here before queueing.
 * Resolves people by id or email address; returns only those whose settings allow `type`.
 * Addresses that match no account have no settings and are allowed.
 */
export async function allowedRecipients(type: string, to: { userIds?: string[]; emails?: string[] }): Promise<Recipient[]> {
  const ids = to.userIds || [];
  const emails = (to.emails || []).map(e => e.trim().toLowerCase()).filter(Boolean);
  if (!ids.length && !emails.length) return [];
  const r = await query(
    `SELECT up.id, COALESCE(u.email, up.email) AS email, up.full_name, s.settings
     FROM user_profiles up
     LEFT JOIN users u ON u.id = up.id
     LEFT JOIN user_email_settings s ON s.user_id = up.id
     WHERE COALESCE(up.is_active, true)
       AND (up.id = ANY($1::uuid[]) OR LOWER(COALESCE(u.email, up.email)) = ANY($2::text[]))`,
    [ids, emails]
  );
  const out: Recipient[] = [];
  const known = new Set<string>();
  for (const row of r.rows) {
    if (row.email) known.add(String(row.email).toLowerCase());
    const raw = row.settings || {};
    if (!row.email || raw.all_off === true || raw[type] === false) continue;
    out.push({ id: row.id, email: row.email, full_name: row.full_name || 'Member' });
  }
  for (const e of emails) if (!known.has(e)) out.push({ id: null, email: e, full_name: 'Member' });
  return out;
}

export interface EmailContent { subject: string; text: string; html: string }

/** Queues one email per allowed recipient (built per person) and wakes the sender. Returns how many were queued. */
export async function queueEmails(
  type: string,
  to: { userIds?: string[]; emails?: string[] },
  build: (r: Recipient) => EmailContent | Promise<EmailContent>
): Promise<number> {
  // Master switch for the new notification emails (broadcasts and reminders already ran before and stay on).
  // Off until the lab turns it on, so a first deploy can't email everyone; nothing is stored up meanwhile.
  if (!['admin_broadcast', 'reminders'].includes(type) && process.env.EMAIL_NOTIFICATIONS_ENABLED !== 'true') return 0;
  const recipients = await allowedRecipients(type, to);
  if (!recipients.length) return 0;
  const values: any[] = [];
  const rows: string[] = [];
  for (const r of recipients) {
    const c = await build(r);
    const b = values.length;
    rows.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`);
    values.push(type, r.id, r.email, c.subject, c.text, c.html);
  }
  await query(
    `INSERT INTO email_log (type, recipient_user_id, recipient_email, subject, body_text, body_html) VALUES ${rows.join(', ')}`,
    values
  );
  kickEmailQueue();
  return recipients.length;
}

// ---------------------------------------------------------------------------
// Sender: one email at a time, oldest first, with a gap between sends so the
// SMTP provider never sees a burst. The queue lives in email_log, so a restart resumes it.
// ---------------------------------------------------------------------------
export const MAX_EMAIL_ATTEMPTS = 3;
export const emailQueueOptions = {
  gapMs: 2000,
  backoffMs: [60_000, 5 * 60_000],
};
type Transport = { sendMail: (msg: any) => Promise<any> };
let transportOverride: Transport | null = null;
let cachedTransport: Transport | null = null;

/** Tests inject a capturing transport here; null restores the SMTP one. */
export function setEmailTransport(t: Transport | null): void {
  transportOverride = t;
}

function currentTransport(): Transport | null {
  if (transportOverride) return transportOverride;
  const cfg = getEmailConfig();
  if (!cfg.user || !cfg.pass) return null;
  return (cachedTransport ||= getTransporter());
}

let processing = false;
let kickTimer: NodeJS.Timeout | null = null;

export function kickEmailQueue(delayMs = 0): void {
  if (kickTimer) clearTimeout(kickTimer);
  kickTimer = setTimeout(() => {
    kickTimer = null;
    processEmailQueue().catch(err => console.error('[EMAIL QUEUE]', err.message));
  }, delayMs);
  kickTimer.unref?.();
}

/** Sends every due queued email, one by one. Safe to call repeatedly. */
export async function processEmailQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    for (;;) {
      const r = await query(
        `SELECT * FROM email_log WHERE status = 'queued' AND next_attempt_at <= now() ORDER BY id LIMIT 1`
      );
      const job = r.rows[0];
      if (!job) break;
      await sendOne(job);
      if (emailQueueOptions.gapMs) await new Promise(res => setTimeout(res, emailQueueOptions.gapMs));
    }
  } finally {
    processing = false;
  }
}

async function sendOne(job: any): Promise<void> {
  const transport = currentTransport();
  if (!transport) {
    await query(`UPDATE email_log SET status = 'skipped', error = 'SMTP is not configured' WHERE id = $1`, [job.id]);
    console.log(`[EMAIL] skipped #${job.id} (${job.type}) to ${job.recipient_email}: SMTP not configured`);
    return;
  }
  const attempts = job.attempts + 1;
  try {
    await transport.sendMail({
      from: getEmailConfig().fromEmail,
      to: job.recipient_email,
      subject: job.subject,
      text: job.body_text,
      html: job.body_html,
    });
    // Sent mail keeps no body: leave emails hold single-use decision links that shouldn't sit in backups.
    await query(`UPDATE email_log SET status = 'sent', attempts = $2, error = NULL, sent_at = now(), body_text = '', body_html = '' WHERE id = $1`, [job.id, attempts]);
    console.log(`[EMAIL] sent #${job.id} (${job.type}) to ${job.recipient_email}`);
  } catch (err: any) {
    const error = String(err?.message || err).slice(0, 1000);
    if (attempts >= MAX_EMAIL_ATTEMPTS) {
      await query(`UPDATE email_log SET status = 'failed', attempts = $2, error = $3 WHERE id = $1`, [job.id, attempts, error]);
      console.error(`[EMAIL] failed #${job.id} (${job.type}) to ${job.recipient_email} after ${attempts} attempts: ${error}`);
      await notifySuperAdminsOfFailure(job, error);
    } else {
      const wait = emailQueueOptions.backoffMs[attempts - 1] ?? emailQueueOptions.backoffMs[emailQueueOptions.backoffMs.length - 1];
      await query(
        `UPDATE email_log SET attempts = $2, error = $3, next_attempt_at = now() + ($4 || ' milliseconds')::interval WHERE id = $1`,
        [job.id, attempts, error, String(wait)]
      );
      console.warn(`[EMAIL] attempt ${attempts} failed for #${job.id} to ${job.recipient_email}; retrying in ${Math.round(wait / 1000)}s`);
      kickEmailQueue(wait + 50);
    }
  }
}

export async function superAdminIds(): Promise<string[]> {
  const r = await query(
    `SELECT id FROM user_profiles WHERE COALESCE(is_active, true) AND (LOWER(user_role) = ANY($1) OR id = $2)`,
    [SUPER_ROLES, BOOTSTRAP_SUPER_ADMIN_ID]
  );
  return r.rows.map((x: any) => x.id);
}

/** Admins and super admins ("concerned authorities"). */
export async function adminIds(): Promise<string[]> {
  const r = await query(
    `SELECT id FROM user_profiles WHERE COALESCE(is_active, true) AND (LOWER(user_role) = ANY($1) OR id = $2)`,
    [['admin', ...SUPER_ROLES], BOOTSTRAP_SUPER_ADMIN_ID]
  );
  return r.rows.map((x: any) => x.id);
}

async function notifySuperAdminsOfFailure(job: any, error: string): Promise<void> {
  for (const id of await superAdminIds()) {
    await createNotification({
      userId: id,
      type: 'system',
      title: 'An email could not be sent',
      message: `"${job.subject}" to ${job.recipient_email} failed ${MAX_EMAIL_ATTEMPTS} times. Last error: ${error}`,
      relatedEntityType: 'email_log',
    });
  }
}

let pollTimer: NodeJS.Timeout | null = null;
/** Picks up retries and anything left queued before a restart. */
export function startEmailQueue(): void {
  if (pollTimer) return;
  pollTimer = setInterval(() => kickEmailQueue(), 60_000);
  kickEmailQueue();
}

// ---------------------------------------------------------------------------
// Shared email layout
// ---------------------------------------------------------------------------
export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function emailLayout(title: string, bodyHtml: string, buttons: Array<{ label: string; url: string; color?: string }> = []): string {
  const cfg = getEmailConfig();
  const btns = buttons.map(b =>
    `<a href="${esc(b.url)}" style="display:inline-block;margin:6px 8px 6px 0;padding:14px 28px;border-radius:8px;background:${b.color || '#2563eb'};color:#ffffff;font-weight:700;font-size:16px;text-decoration:none;">${esc(b.label)}</a>`
  ).join('');
  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#1f2937;">
  <h2 style="color:#1a56db;margin:0 0 16px;">${esc(title)}</h2>
  ${bodyHtml}
  ${btns ? `<div style="margin:20px 0;">${btns}</div>` : ''}
  <p style="color:#6b7280;font-size:12px;margin-top:24px;">${esc(cfg.appName)} &middot; <a href="${esc(cfg.appUrl)}">${esc(cfg.appUrl)}</a><br>
  To change which emails you receive, ask an administrator.</p>
</div>`;
}
