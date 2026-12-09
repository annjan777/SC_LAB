import crypto from 'crypto';
import { query } from '../config/database.js';
import { createNotification } from './notificationService.js';
import { getEmailConfig } from '../utils/email.js';
import { adminIds, queueEmails, emailLayout, esc, roleLevel } from './emailNotificationService.js';

const appUrl = () => getEmailConfig().appUrl.replace(/\/+$/, '');
const fmtType = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : '');

function rows(pairs: Array<[string, unknown]>): string {
  return `<table style="border-collapse:collapse;font-size:14px;">${pairs
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;">${esc(k)}</td><td style="padding:4px 0;">${esc(v)}</td></tr>`)
    .join('')}</table>`;
}
const textRows = (pairs: Array<[string, unknown]>) =>
  pairs.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}: ${v}`).join('\n');

async function personName(id: string | null | undefined): Promise<string> {
  if (!id) return 'Someone';
  const r = await query('SELECT full_name, email FROM user_profiles WHERE id = $1', [id]);
  return r.rows[0]?.full_name || r.rows[0]?.email || 'Someone';
}

// ---------------------------------------------------------------------------
// New purchase request / new leave application (called from the generic CRUD routes)
// ---------------------------------------------------------------------------
/** Runs after a create/update on a request table; never throws (the request has already succeeded). */
export async function onRequestSaved(table: string, row: any, before: any | null): Promise<void> {
  try {
    if (table === 'leave_requests' && !before && row?.status === 'pending') {
      await notifyNewLeaveRequest(row);
    } else if (table === 'purchase_requests' && row?.status === 'submitted' && before?.status !== 'submitted') {
      await notifyNewPurchaseRequest(row);
    }
  } catch (err: any) {
    console.error('[NOTIFY] request event failed:', err.message);
  }
}

export async function notifyNewPurchaseRequest(pr: any): Promise<void> {
  const who = await personName(pr.requested_by);
  const admins = (await adminIds()).filter(id => id !== pr.requested_by);
  for (const id of admins) {
    await createNotification({
      userId: id, type: 'procurement', title: 'New Purchase Request',
      message: `${who} requested ${pr.quantity || 1} × ${pr.item_name}.`,
      relatedEntityType: 'purchase_requests', relatedEntityId: pr.id, actionUrl: '/admin/procurement',
    });
  }
  const details: Array<[string, unknown]> = [
    ['Requested by', who], ['Item', pr.item_name], ['Category', pr.category], ['Quantity', pr.quantity],
    ['Estimated cost', pr.estimated_cost], ['Vendor', pr.vendor_name], ['Purpose', pr.purpose],
  ];
  const url = `${appUrl()}/admin/procurement`;
  await queueEmails('purchase_new', { userIds: admins }, () => ({
    subject: `New purchase request: ${pr.item_name} (${who})`,
    text: `${who} submitted a purchase request.\n\n${textRows(details)}\n\nReview it: ${url}`,
    html: emailLayout('New purchase request', `<p>${esc(who)} submitted a purchase request.</p>${rows(details)}`, [{ label: 'Review in SC Lab', url }]),
  }));
}

// ---------------------------------------------------------------------------
// Leave: email with Approve / Reject links, and the shared decision path
// ---------------------------------------------------------------------------
export const LEAVE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/** One single-use token per (leave, action, admin). Only the hash is stored. */
export async function createLeaveDecisionToken(leaveId: string, action: 'approve' | 'reject', adminId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(
    `INSERT INTO leave_decision_tokens (token_hash, leave_request_id, action, admin_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' milliseconds')::interval)`,
    [hashToken(token), leaveId, action, adminId, String(LEAVE_TOKEN_TTL_MS)]
  );
  return token;
}

function leaveDetails(lr: any, who: string): Array<[string, unknown]> {
  const from = String(lr.from_date).slice(0, 10);
  const to = String(lr.to_date).slice(0, 10);
  return [['Applicant', who], ['Leave type', fmtType(lr.leave_type)], ['Dates', from === to ? from : `${from} to ${to}`], ['Reason', lr.reason]];
}

export async function notifyNewLeaveRequest(lr: any): Promise<void> {
  const who = await personName(lr.requested_by);
  const admins = (await adminIds()).filter(id => id !== lr.requested_by);
  for (const id of admins) {
    await createNotification({
      userId: id, type: 'leave', title: 'New Leave Application',
      message: `${who} applied for ${lr.leave_type} leave (${String(lr.from_date).slice(0, 10)} to ${String(lr.to_date).slice(0, 10)}).`,
      relatedEntityType: 'leave_requests', relatedEntityId: lr.id, actionUrl: '/admin/leaves',
    });
  }
  const details = leaveDetails(lr, who);
  await queueEmails('leave_new', { userIds: admins }, async (admin) => {
    const approveUrl = `${appUrl()}/leave-decision?token=${await createLeaveDecisionToken(lr.id, 'approve', admin.id!)}`;
    const rejectUrl = `${appUrl()}/leave-decision?token=${await createLeaveDecisionToken(lr.id, 'reject', admin.id!)}`;
    return {
      subject: `Leave application: ${who}, ${String(lr.from_date).slice(0, 10)}`,
      text: `${who} applied for leave.\n\n${textRows(details)}\n\nApprove: ${approveUrl}\nReject: ${rejectUrl}\n\nYou will be asked to sign in and confirm. The links work for 7 days and only for you.`,
      html: emailLayout('New leave application', `<p>${esc(who)} applied for leave.</p>${rows(details)}`, [
        { label: 'Approve', url: approveUrl, color: '#16a34a' },
        { label: 'Reject', url: rejectUrl, color: '#dc2626' },
      ]) + `<p style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:0 20px;color:#6b7280;font-size:12px;">You will be asked to sign in and confirm. These links work for 7 days and only for you.</p>`,
    };
  });
}

/**
 * The single leave decision path (in-app buttons and the email page both use it):
 * conditional update so two deciders can't both win, bell notification and email to the applicant.
 * Returns the updated row, or null if the request was no longer pending.
 */
export async function decideLeaveRequest(id: string, actorId: string, decision: 'approve' | 'reject', remarks?: string | null): Promise<any | null> {
  const result = await query(
    `UPDATE leave_requests
     SET status = $1, approved_by = $2, approved_at = now(), admin_remarks = $3
     WHERE id = $4 AND status = 'pending'
     RETURNING *`,
    [decision === 'approve' ? 'approved' : 'rejected', actorId, remarks || null, id]
  );
  const lr = result.rows[0];
  if (!lr) return null;
  const approved = decision === 'approve';
  await createNotification({
    userId: lr.requested_by,
    type: 'leave',
    title: approved ? 'Leave Request Approved' : 'Leave Request Rejected',
    message: approved ? `Your leave request has been approved.` : `Your leave request was rejected.`,
    relatedEntityType: 'leave_requests',
    relatedEntityId: lr.id,
    actionUrl: `/leaves`,
  });
  try {
    const decider = await personName(actorId);
    const details: Array<[string, unknown]> = [
      ...leaveDetails(lr, await personName(lr.requested_by)).slice(1, 3),
      [approved ? 'Approved by' : 'Rejected by', decider],
      ['Remarks', lr.admin_remarks],
    ];
    const word = approved ? 'approved' : 'rejected';
    await queueEmails('leave_decision', { userIds: [lr.requested_by] }, (r) => ({
      subject: `Your leave was ${word}`,
      text: `Hi ${r.full_name},\n\nYour leave request was ${word}.\n\n${textRows(details)}\n\n${appUrl()}/leaves`,
      html: emailLayout(`Your leave was ${word}`, `<p>Hi ${esc(r.full_name)},</p><p>Your leave request was <strong>${word}</strong>.</p>${rows(details)}`, [
        { label: 'Open SC Lab', url: `${appUrl()}/leaves` },
      ]),
    }));
  } catch (err: any) {
    console.error('[NOTIFY] leave decision email failed:', err.message);
  }
  return lr;
}

export class DecisionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function loadToken(token: unknown): Promise<any> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) throw new DecisionError(400, 'This link is not valid.');
  const r = await query(
    `SELECT t.*, t.expires_at < now() AS expired FROM leave_decision_tokens t WHERE token_hash = $1`,
    [hashToken(token)]
  );
  if (!r.rows[0]) throw new DecisionError(404, 'This link is not valid.');
  return r.rows[0];
}

async function leaveView(leaveId: string): Promise<any> {
  const r = await query(
    `SELECT lr.id, lr.leave_type, lr.from_date::text AS from_date, lr.to_date::text AS to_date, lr.reason, lr.status,
            lr.approved_at, lr.admin_remarks, ap.full_name AS applicant_name, dp.full_name AS decided_by_name
     FROM leave_requests lr
     LEFT JOIN user_profiles ap ON ap.id = lr.requested_by
     LEFT JOIN user_profiles dp ON dp.id = lr.approved_by
     WHERE lr.id = $1`,
    [leaveId]
  );
  return r.rows[0] || null;
}

type Actor = { id: string; user_role?: string; permissions: Set<string> };

function assertDecider(t: any, actor: Actor): void {
  if (t.admin_id !== actor.id) throw new DecisionError(403, 'This link was sent to a different admin. Open the leave from the Leaves page instead.');
  if (roleLevel(actor) === 'user' || !actor.permissions.has('approve_leaves')) {
    throw new DecisionError(403, 'You are not allowed to approve or reject leave.');
  }
}

/** What the decision page shows. Read-only. */
export async function lookupLeaveDecision(token: unknown, actor: Actor) {
  const t = await loadToken(token);
  assertDecider(t, actor);
  const leave = await leaveView(t.leave_request_id);
  if (!leave) throw new DecisionError(404, 'This leave request no longer exists.');
  const usable = leave.status === 'pending' && !t.used_at && !t.expired;
  return {
    action: t.action as 'approve' | 'reject',
    leave,
    usable,
    reason: leave.status !== 'pending' ? 'decided' : t.used_at ? 'used' : t.expired ? 'expired' : null,
  };
}

/** Confirms a decision from the email page: signed-in, same admin, unused, unexpired token. */
export async function confirmLeaveDecision(token: unknown, actor: Actor, remarks: unknown) {
  const t = await loadToken(token);
  assertDecider(t, actor);
  const note = typeof remarks === 'string' ? remarks.trim().slice(0, 2000) : '';
  if (t.action === 'reject' && !note) throw new DecisionError(400, 'Please give a reason for rejecting.');
  const leave = await leaveView(t.leave_request_id);
  if (!leave) throw new DecisionError(404, 'This leave request no longer exists.');
  if (leave.status !== 'pending') return { decided: false, leave };
  if (t.expired) throw new DecisionError(410, 'This link has expired. Open the leave from the Leaves page instead.');
  // Single use: only the first confirm with this token gets past here.
  const used = await query(
    `UPDATE leave_decision_tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING 1`,
    [t.token_hash]
  );
  if (!used.rows[0]) throw new DecisionError(410, 'This link has already been used.');
  const row = await decideLeaveRequest(t.leave_request_id, actor.id, t.action, note || null);
  return { decided: !!row, leave: await leaveView(t.leave_request_id) };
}

// ---------------------------------------------------------------------------
// Work newly assigned to someone
// ---------------------------------------------------------------------------
export async function notifyWorkAssigned(work: any, assignerId: string): Promise<void> {
  try {
    if (!work?.user_id || work.user_id === assignerId) return;
    const by = await personName(assignerId);
    const key = work.issue_key ? `[${work.issue_key}] ` : '';
    await createNotification({
      userId: work.user_id, type: 'work', title: 'New Work Assigned',
      message: `${by} assigned you ${key}${work.work_title}.`,
      relatedEntityType: 'assigned_work', relatedEntityId: work.id, actionUrl: `/work-overview?workId=${work.id}`,
    });
    const url = `${appUrl()}/work-overview?workId=${work.id}`;
    const details: Array<[string, unknown]> = [
      ['Work', `${key}${work.work_title}`], ['Assigned by', by], ['Project', work.project_name],
      ['Due', work.end_date ? String(work.end_date).slice(0, 10) : null], ['Priority', work.priority],
    ];
    await queueEmails('work_assigned', { userIds: [work.user_id] }, (r) => ({
      subject: `New work assigned: ${work.work_title}`,
      text: `Hi ${r.full_name},\n\n${by} assigned you new work.\n\n${textRows(details)}\n\n${url}`,
      html: emailLayout('New work assigned to you', `<p>Hi ${esc(r.full_name)},</p><p>${esc(by)} assigned you new work.</p>${rows(details)}`, [{ label: 'Open the work', url }]),
    }));
  } catch (err: any) {
    console.error('[NOTIFY] work assignment failed:', err.message);
  }
}
