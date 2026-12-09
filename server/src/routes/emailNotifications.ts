import { Router, Request, Response } from 'express';
import { query } from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { logAuditEvent } from '../services/auditLogger.js';
import { EMAIL_TYPES, canEditEmailSettings, getEmailSettings, saveEmailSettings } from '../services/emailNotificationService.js';
import { DecisionError, confirmLeaveDecision, lookupLeaveDecision } from '../services/notificationEventsService.js';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = Object.entries(EMAIL_TYPES).map(([key, label]) => ({ key, label }));

async function loadTarget(id: string, res: Response): Promise<{ id: string; user_role: string } | null> {
  if (!UUID_RE.test(id)) { res.status(400).json({ error: 'Invalid user id' }); return null; }
  const r = await query('SELECT id, user_role FROM user_profiles WHERE id = $1', [id]);
  if (!r.rows[0]) { res.status(404).json({ error: 'User not found' }); return null; }
  return r.rows[0];
}

// GET /api/email-notifications/settings/:userId — your own (read-only) or someone you may edit
router.get('/settings/:userId', authenticate, async (req: Request, res: Response) => {
  try {
    const target = await loadTarget(req.params.userId, res);
    if (!target) return;
    const canEdit = canEditEmailSettings(req.user!, target);
    if (!canEdit && target.id !== req.user!.id) return res.status(403).json({ error: 'You cannot view these settings' });
    res.json({ settings: await getEmailSettings(target.id), types: TYPES, can_edit: canEdit });
  } catch (err: any) {
    console.error(err); res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PUT /api/email-notifications/settings/:userId — body: { all_off?: boolean, <type>?: boolean }
router.put('/settings/:userId', authenticate, async (req: Request, res: Response) => {
  try {
    const target = await loadTarget(req.params.userId, res);
    if (!target) return;
    if (!canEditEmailSettings(req.user!, target)) {
      return res.status(403).json({
        error: target.id === req.user!.id
          ? 'You cannot change your own email settings. Ask an administrator.'
          : 'You are not allowed to change this person\'s email settings.',
      });
    }
    const before = await getEmailSettings(target.id);
    const settings = await saveEmailSettings(target.id, req.body, req.user!.id);
    await logAuditEvent({
      userId: req.user!.id, action: 'UPDATE', entityType: 'user_email_settings', entityId: target.id,
      oldValue: before, newValue: settings,
    });
    res.json({ settings, types: TYPES, can_edit: true });
  } catch (err: any) {
    console.error(err); res.status(500).json({ error: 'Internal Server Error' });
  }
});

function decisionError(err: any, res: Response) {
  if (err instanceof DecisionError) return res.status(err.status).json({ error: err.message });
  console.error(err); res.status(500).json({ error: 'Internal Server Error' });
}

// POST /api/email-notifications/leave-decision/lookup — body: { token }
// (token in the body, not the URL, so it never lands in access logs)
router.post('/leave-decision/lookup', authenticate, async (req: Request, res: Response) => {
  try {
    res.json(await lookupLeaveDecision(req.body?.token, req.user!));
  } catch (err) { decisionError(err, res); }
});

// POST /api/email-notifications/leave-decision — body: { token, remarks }
router.post('/leave-decision', authenticate, async (req: Request, res: Response) => {
  try {
    const out = await confirmLeaveDecision(req.body?.token, req.user!, req.body?.remarks);
    if (out.decided) {
      await logAuditEvent({
        userId: req.user!.id, action: out.leave.status === 'approved' ? 'APPROVE' : 'REJECT',
        entityType: 'leave_requests', entityId: out.leave.id, newValue: { ...out.leave, via: 'email_link' },
      });
    }
    res.json(out);
  } catch (err) { decisionError(err, res); }
});

export default router;
