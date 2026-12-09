import { Router, Request, Response, NextFunction } from 'express';
import { isSuperAdminName, viewerIsSuperAdmin } from '../utils/superAdminMask.js';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import { query, transaction } from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { createNotification } from '../services/notificationService.js';
import { getStorageAdapter } from '../services/storage/storageAdapter.js';
import {
  isFormAdmin, isUserInAudience, getFormPrompt, cleanQuestion, validateAnswers, csvCell, answerText, isOpen,
  IN_AUDIENCE_SQL, IS_OPEN_SQL, FILE_MAX_BYTES, FILE_ALLOWED_EXT, FILE_ALLOWED_MIME, QuestionInput,
} from '../services/formService.js';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_MAX_BYTES, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!FILE_ALLOWED_EXT.includes(ext) || !FILE_ALLOWED_MIME.includes(file.mimetype)) {
      return cb(Object.assign(new Error('Files must be PDF, Word, Excel, JPG or PNG'), { statusCode: 400 }));
    }
    cb(null, true);
  },
});

function parseUpload(req: Request, res: Response, next: NextFunction) {
  upload.any()(req, res, (err: any) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Each file must be 10 MB or smaller' });
    return res.status(400).json({ error: err.message || 'Upload failed' });
  });
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isFormAdmin(req.user!)) return res.status(403).json({ error: 'Only admins can manage forms' });
  next();
}

function checkId(req: Request, res: Response, next: NextFunction) {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Form not found' });
  next();
}

const fail = (res: Response, err: any) => {
  console.error('[FORMS]', err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
};

// ─────────────────────────────── Admin: build and manage ───────────────────────────────

interface AudienceInput { all: boolean; roleIds: string[]; userIds: string[] }

function cleanForm(body: any): { error: string } | { title: string; description: string | null; deadline: string | null; audience: AudienceInput; questions: QuestionInput[] } {
  const title = String(body?.title || '').trim();
  if (!title) return { error: 'Please give the form a title' };
  if (title.length > 200) return { error: 'Title is too long' };
  let deadline: string | null = null;
  if (body.deadline) {
    const d = new Date(body.deadline);
    if (isNaN(d.getTime())) return { error: 'Deadline is not a valid date' };
    deadline = d.toISOString();
  }
  const ids = (v: any) => (Array.isArray(v) ? [...new Set(v.filter((x: any) => typeof x === 'string' && UUID_RE.test(x)))] as string[] : []);
  const audience = { all: !!body.audience?.all, roleIds: ids(body.audience?.roleIds), userIds: ids(body.audience?.userIds) };
  if (!audience.all && audience.roleIds.length === 0 && audience.userIds.length === 0) {
    return { error: 'Choose who should fill this form' };
  }
  const raw = Array.isArray(body.questions) ? body.questions : [];
  if (raw.length === 0) return { error: 'Add at least one question' };
  if (raw.length > 100) return { error: 'A form can have at most 100 questions' };
  const questions: QuestionInput[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = cleanQuestion(raw[i], i);
    if ('error' in c) return c;
    questions.push(c.question);
  }
  return { title, description: body.description ? String(body.description).trim().slice(0, 5000) : null, deadline, audience, questions };
}

async function writeAudience(client: any, formId: string, a: AudienceInput) {
  await client.query('DELETE FROM form_audience WHERE form_id = $1', [formId]);
  if (a.roleIds.length) {
    await client.query(`INSERT INTO form_audience (form_id, role_id) SELECT $1, id FROM roles WHERE id = ANY($2::uuid[])`, [formId, a.roleIds]);
  }
  if (a.userIds.length) {
    await client.query(`INSERT INTO form_audience (form_id, user_id) SELECT $1, id FROM users WHERE id = ANY($2::uuid[])`, [formId, a.userIds]);
  }
}

async function insertQuestion(client: any, formId: string, q: QuestionInput, position: number) {
  await client.query(
    `INSERT INTO form_questions (form_id, position, type, title, help_text, required, options, settings)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [formId, position, q.type, q.title, q.help_text, q.required, JSON.stringify(q.options || []), JSON.stringify(q.settings || {})]
  );
}

// GET /api/forms/admin/list — every form with audience size and response counts
router.get('/admin/list', authenticate, requireAdmin, async (_req, res) => {
  try {
    const r = await query(`
      SELECT f.id, f.title, f.audience_all, f.deadline, f.is_closed, f.created_at, ${IS_OPEN_SQL} AS is_open,
        (SELECT COUNT(*)::int FROM user_profiles up WHERE ${IN_AUDIENCE_SQL}) AS audience_count,
        (SELECT COUNT(*)::int FROM form_responses r WHERE r.form_id = f.id AND r.status = 'submitted') AS submitted_count,
        (SELECT COUNT(*)::int FROM form_responses r WHERE r.form_id = f.id AND r.status = 'skipped') AS skipped_count,
        (SELECT COALESCE(array_agg(ro.name ORDER BY ro.name), '{}') FROM form_audience fa JOIN roles ro ON ro.id = fa.role_id WHERE fa.form_id = f.id) AS role_names,
        (SELECT COUNT(*)::int FROM form_audience fa WHERE fa.form_id = f.id AND fa.user_id IS NOT NULL) AS people_count
      FROM forms f ORDER BY f.created_at DESC`);
    res.json(r.rows);
  } catch (err) { fail(res, err); }
});

// GET /api/forms/admin/roles — roles to pick an audience from
router.get('/admin/roles', authenticate, requireAdmin, async (req, res) => {
  try {
    const r = await query('SELECT id, name FROM roles ORDER BY name');
    res.json(r.rows.filter((row: any) => viewerIsSuperAdmin(req) || !isSuperAdminName(row.name)));
  } catch (err) { fail(res, err); }
});

// POST /api/forms/admin — create a form with its questions and audience
router.post('/admin', authenticate, requireAdmin, async (req, res) => {
  const c = cleanForm(req.body);
  if ('error' in c) return res.status(400).json({ error: c.error });
  try {
    const id = await transaction(async (client) => {
      const f = await client.query(
        'INSERT INTO forms (title, description, deadline, audience_all, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [c.title, c.description, c.deadline, c.audience.all, req.user!.id]
      );
      const formId = f.rows[0].id;
      await writeAudience(client, formId, c.audience);
      for (let i = 0; i < c.questions.length; i++) await insertQuestion(client, formId, c.questions[i], i);
      return formId;
    });
    res.status(201).json({ id });
  } catch (err) { fail(res, err); }
});

async function loadForm(formId: string) {
  const f = await query(`SELECT f.*, ${IS_OPEN_SQL} AS is_open FROM forms f WHERE f.id = $1`, [formId]);
  if (!f.rows[0]) return null;
  const q = await query(
    `SELECT q.id, q.position, q.type, q.title, q.help_text, q.required, q.options, q.settings,
       EXISTS (SELECT 1 FROM form_answers a WHERE a.question_id = q.id) AS has_answers
     FROM form_questions q WHERE q.form_id = $1 ORDER BY q.position`, [formId]);
  return { ...f.rows[0], questions: q.rows };
}

// GET /api/forms/admin/:id — form, questions and audience for the builder
router.get('/admin/:id', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const form = await loadForm(req.params.id);
    if (!form) return res.status(404).json({ error: 'Form not found' });
    const a = await query('SELECT role_id, user_id FROM form_audience WHERE form_id = $1', [req.params.id]);
    const r = await query('SELECT COUNT(*)::int AS n FROM form_responses WHERE form_id = $1', [req.params.id]);
    res.json({
      ...form,
      response_total: r.rows[0].n,
      audience: {
        all: form.audience_all,
        roleIds: a.rows.filter((x: any) => x.role_id).map((x: any) => x.role_id),
        userIds: a.rows.filter((x: any) => x.user_id).map((x: any) => x.user_id),
      },
    });
  } catch (err) { fail(res, err); }
});

// PUT /api/forms/admin/:id — save the builder. Answered questions cannot be deleted or change type.
router.put('/admin/:id', authenticate, requireAdmin, checkId, async (req, res) => {
  const c = cleanForm(req.body);
  if ('error' in c) return res.status(400).json({ error: c.error });
  try {
    const existing = await query(
      `SELECT q.id, q.type, q.title, EXISTS (SELECT 1 FROM form_answers a WHERE a.question_id = q.id) AS has_answers
       FROM form_questions q WHERE q.form_id = $1`, [req.params.id]);
    const f = await query('SELECT id FROM forms WHERE id = $1', [req.params.id]);
    if (!f.rows[0]) return res.status(404).json({ error: 'Form not found' });
    const byId = new Map(existing.rows.map((q: any) => [q.id, q]));
    const keptIds = new Set(c.questions.map((q) => q.id).filter((id) => id && byId.has(id)));
    for (const q of existing.rows) {
      if (q.has_answers && !keptIds.has(q.id)) {
        return res.status(409).json({ error: `"${q.title}" already has answers and cannot be deleted` });
      }
    }
    for (const q of c.questions) {
      const old: any = q.id ? byId.get(q.id) : null;
      if (old?.has_answers && old.type !== q.type) {
        return res.status(409).json({ error: `"${old.title}" already has answers, so its type cannot change` });
      }
    }
    await transaction(async (client) => {
      await client.query(
        'UPDATE forms SET title = $2, description = $3, deadline = $4, audience_all = $5, updated_at = now() WHERE id = $1',
        [req.params.id, c.title, c.description, c.deadline, c.audience.all]
      );
      await writeAudience(client, req.params.id, c.audience);
      const removed = existing.rows.filter((q: any) => !keptIds.has(q.id)).map((q: any) => q.id);
      if (removed.length) await client.query('DELETE FROM form_questions WHERE id = ANY($1::uuid[])', [removed]);
      for (let i = 0; i < c.questions.length; i++) {
        const q = c.questions[i];
        if (q.id && keptIds.has(q.id)) {
          await client.query(
            `UPDATE form_questions SET position = $2, type = $3, title = $4, help_text = $5, required = $6, options = $7, settings = $8
             WHERE id = $1 AND form_id = $9`,
            [q.id, i, q.type, q.title, q.help_text, q.required, JSON.stringify(q.options || []), JSON.stringify(q.settings || {}), req.params.id]
          );
        } else {
          await insertQuestion(client, req.params.id, q, i);
        }
      }
    });
    res.json({ id: req.params.id });
  } catch (err) { fail(res, err); }
});

// POST /api/forms/admin/:id/status { closed } — close or reopen
router.post('/admin/:id/status', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const r = await query('UPDATE forms SET is_closed = $2, updated_at = now() WHERE id = $1 RETURNING id, is_closed',
      [req.params.id, !!req.body?.closed]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Form not found' });
    res.json(r.rows[0]);
  } catch (err) { fail(res, err); }
});

// DELETE /api/forms/admin/:id — removes the form, its responses and uploaded files
router.delete('/admin/:id', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const files = await query(
      `SELECT a.file_path FROM form_answers a JOIN form_responses r ON r.id = a.response_id
       WHERE r.form_id = $1 AND a.file_path IS NOT NULL`, [req.params.id]);
    const r = await query('DELETE FROM forms WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Form not found' });
    const storage = getStorageAdapter();
    await Promise.all(files.rows.map((f: any) => storage.deleteFile(f.file_path)));
    res.json({ deleted: true });
  } catch (err) { fail(res, err); }
});

/** One row per audience member (or past responder), with their answers keyed by question id. */
async function loadResponseTable(formId: string) {
  const form = await loadForm(formId);
  if (!form) return null;
  const people = await query(`
    SELECT up.id AS user_id, up.full_name, u.email, r.id AS response_id, r.status, r.skip_reason, r.submitted_at, r.updated_at
    FROM forms f
    JOIN user_profiles up ON TRUE
    JOIN users u ON u.id = up.id
    LEFT JOIN form_responses r ON r.form_id = f.id AND r.user_id = up.id
    WHERE f.id = $1 AND ((${IN_AUDIENCE_SQL}) OR r.id IS NOT NULL)
    ORDER BY up.full_name NULLS LAST, u.email`, [formId]);
  const answers = await query(`
    SELECT a.id, a.response_id, a.question_id, a.value, a.file_name
    FROM form_answers a JOIN form_responses r ON r.id = a.response_id WHERE r.form_id = $1`, [formId]);
  const byResponse = new Map<string, Record<string, any>>();
  for (const a of answers.rows) {
    if (!byResponse.has(a.response_id)) byResponse.set(a.response_id, {});
    byResponse.get(a.response_id)![a.question_id] = { answer_id: a.id, value: a.value, file_name: a.file_name };
  }
  const rows = people.rows.map((p: any) => ({
    user_id: p.user_id,
    full_name: p.full_name,
    email: p.email,
    status: p.status || 'pending',
    skip_reason: p.skip_reason,
    submitted_at: p.submitted_at,
    answers: p.response_id ? byResponse.get(p.response_id) || {} : {},
  }));
  return { form, rows };
}

// GET /api/forms/admin/:id/responses — response table, skips and non-responders
router.get('/admin/:id/responses', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const t = await loadResponseTable(req.params.id);
    if (!t) return res.status(404).json({ error: 'Form not found' });
    res.json(t);
  } catch (err) { fail(res, err); }
});

// GET /api/forms/admin/:id/csv — same table as CSV
router.get('/admin/:id/csv', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const t = await loadResponseTable(req.params.id);
    if (!t) return res.status(404).json({ error: 'Form not found' });
    const qs = t.form.questions;
    const header = ['Name', 'Email', 'Status', 'Submitted at', 'Skip reason', ...qs.map((q: any) => q.title)];
    const lines = [header.map(csvCell).join(',')];
    for (const r of t.rows) {
      lines.push([
        r.full_name, r.email, r.status, r.submitted_at ? new Date(r.submitted_at).toISOString() : '', r.skip_reason,
        ...qs.map((q: any) => answerText(q.type, r.answers[q.id]?.value, r.answers[q.id]?.file_name)),
      ].map(csvCell).join(','));
    }
    const name = t.form.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'form';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}_responses.csv"`);
    res.send('﻿' + lines.join('\r\n'));
  } catch (err) { fail(res, err); }
});

// POST /api/forms/admin/:id/remind — in-app reminder to everyone who has not filled or skipped
router.post('/admin/:id/remind', authenticate, requireAdmin, checkId, async (req, res) => {
  try {
    const f = await query('SELECT id, title FROM forms f WHERE id = $1', [req.params.id]);
    if (!f.rows[0]) return res.status(404).json({ error: 'Form not found' });
    const people = await query(`
      SELECT up.id FROM forms f JOIN user_profiles up ON TRUE
      WHERE f.id = $1 AND ${IN_AUDIENCE_SQL}
        AND NOT EXISTS (SELECT 1 FROM form_responses r WHERE r.form_id = f.id AND r.user_id = up.id)`, [req.params.id]);
    await Promise.all(people.rows.map((p: any) => createNotification({
      userId: p.id,
      type: 'reminder',
      title: 'Please fill in a form',
      message: `Reminder: please fill in "${f.rows[0].title}".`,
      relatedEntityType: 'form',
      relatedEntityId: f.rows[0].id,
      actionUrl: `/forms/${f.rows[0].id}`,
    })));
    res.json({ reminded: people.rows.length });
  } catch (err) { fail(res, err); }
});

// ─────────────────────────────── Members: list, fill, skip ───────────────────────────────

// GET /api/forms/mine — open forms meant for me, plus any I already answered or skipped
router.get('/mine', authenticate, async (req, res) => {
  try {
    const r = await query(`
      SELECT f.id, f.title, f.description, f.deadline, ${IS_OPEN_SQL} AS is_open,
        COALESCE(r.status, 'to_fill') AS status, r.submitted_at, r.skip_reason
      FROM forms f
      JOIN user_profiles up ON up.id = $1
      LEFT JOIN form_responses r ON r.form_id = f.id AND r.user_id = $1
      WHERE r.id IS NOT NULL OR (${IS_OPEN_SQL} AND ${IN_AUDIENCE_SQL})
      ORDER BY (r.id IS NULL) DESC, f.deadline NULLS LAST, f.created_at DESC`, [req.user!.id]);
    res.json(r.rows.map((x: any) => ({ ...x, status: x.status === 'submitted' ? 'filled' : x.status })));
  } catch (err) { fail(res, err); }
});

// GET /api/forms/prompt — next form for the pop-up, or null
router.get('/prompt', authenticate, async (req, res) => {
  res.json({ form: await getFormPrompt(req.user!.id) });
});

// GET /api/forms/answers/:answerId/download — only the responder and admins
router.get('/answers/:answerId/download', authenticate, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.answerId)) return res.status(404).json({ error: 'File not found' });
    const r = await query(
      `SELECT a.file_path, a.file_name, r.user_id FROM form_answers a JOIN form_responses r ON r.id = a.response_id WHERE a.id = $1`,
      [req.params.answerId]);
    const a = r.rows[0];
    if (!a || !a.file_path) return res.status(404).json({ error: 'File not found' });
    if (a.user_id !== req.user!.id && !isFormAdmin(req.user!)) return res.status(404).json({ error: 'File not found' });
    const full = path.resolve(a.file_path);
    if (!full.startsWith(UPLOAD_DIR + path.sep)) return res.status(404).json({ error: 'File not found' });
    res.download(full, a.file_name || path.basename(full));
  } catch (err) { fail(res, err); }
});

/** Form for the fill view, only if the user is in its audience or already responded. */
async function loadFormForMember(formId: string, userId: string) {
  const form = await loadForm(formId);
  if (!form) return null;
  const resp = await query('SELECT id, status, skip_reason, submitted_at FROM form_responses WHERE form_id = $1 AND user_id = $2', [formId, userId]);
  if (!resp.rows[0] && !(await isUserInAudience(formId, userId))) return null;
  return { form, response: resp.rows[0] || null };
}

// GET /api/forms/:id — fill view: form, questions, and my own response if any
router.get('/:id', authenticate, checkId, async (req, res) => {
  try {
    const m = await loadFormForMember(req.params.id, req.user!.id);
    if (!m) return res.status(404).json({ error: 'Form not found' });
    let answers: Record<string, any> = {};
    if (m.response) {
      const a = await query('SELECT id, question_id, value, file_name FROM form_answers WHERE response_id = $1', [m.response.id]);
      answers = Object.fromEntries(a.rows.map((x: any) => [x.question_id, { answer_id: x.id, value: x.value, file_name: x.file_name }]));
    }
    const { created_by, audience_all, ...form } = m.form;
    form.questions = form.questions.map(({ has_answers, ...q }: any) => q);
    res.json({ form, response: m.response, answers });
  } catch (err) { fail(res, err); }
});

// POST /api/forms/:id/respond — multipart: `answers` (JSON) + files named file_<questionId>
// Access is checked before the upload is read, so people outside the audience can't make the server buffer files.
async function respondGate(req: Request, res: Response, next: NextFunction) {
  try {
    const m = await loadFormForMember(req.params.id, req.user!.id);
    if (!m) return res.status(404).json({ error: 'Form not found' });
    if (!isOpen(m.form)) return res.status(409).json({ error: 'This form is closed and no longer accepts responses' });
    if (m.response?.status === 'submitted') return res.status(409).json({ error: 'You have already filled this form' });
    res.locals.memberForm = m;
    next();
  } catch (err) { fail(res, err); }
}

router.post('/:id/respond', authenticate, checkId, respondGate, parseUpload, async (req, res) => {
  try {
    const m = res.locals.memberForm;

    let answers: Record<string, any> = {};
    try {
      answers = typeof req.body.answers === 'string' ? JSON.parse(req.body.answers) : (req.body.answers || {});
    } catch { return res.status(400).json({ error: 'Answers could not be read' }); }

    const questions = m.form.questions;
    const fileQs = new Set(questions.filter((q: any) => q.type === 'file').map((q: any) => q.id));
    const files = new Map<string, Express.Multer.File>();
    for (const f of (req.files as Express.Multer.File[]) || []) {
      const qid = f.fieldname.replace(/^file_/, '');
      if (!fileQs.has(qid)) return res.status(400).json({ error: 'A file was sent for a question that does not take files' });
      files.set(qid, f);
    }
    const { errors, values } = validateAnswers(questions, answers, new Set(files.keys()));
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Please fix the highlighted answers', fieldErrors: errors });

    const storage = getStorageAdapter();
    const stored: Array<{ question_id: string; file_path: string; file_name: string }> = [];
    for (const [qid, f] of files) {
      const name = path.basename(f.originalname).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(-100);
      const { filepath } = await storage.uploadFile({ filename: `form_${crypto.randomBytes(6).toString('hex')}_${name}`, buffer: f.buffer, mimeType: f.mimetype });
      stored.push({ question_id: qid, file_path: filepath, file_name: name });
    }

    try {
      await transaction(async (client) => {
        // ON CONFLICT turns a previous skip into a submission; a second submission is refused below.
        const r = await client.query(`
          INSERT INTO form_responses (form_id, user_id, status, submitted_at) VALUES ($1, $2, 'submitted', now())
          ON CONFLICT (form_id, user_id) DO UPDATE SET status = 'submitted', skip_reason = NULL, submitted_at = now(), updated_at = now()
            WHERE form_responses.status = 'skipped'
          RETURNING id`, [req.params.id, req.user!.id]);
        if (!r.rows[0]) throw Object.assign(new Error('already'), { already: true });
        const rid = r.rows[0].id;
        for (const v of values) {
          await client.query('INSERT INTO form_answers (response_id, question_id, value) VALUES ($1, $2, $3)', [rid, v.question_id, JSON.stringify(v.value)]);
        }
        for (const s of stored) {
          await client.query('INSERT INTO form_answers (response_id, question_id, file_path, file_name) VALUES ($1, $2, $3, $4)', [rid, s.question_id, s.file_path, s.file_name]);
        }
      });
    } catch (e: any) {
      await Promise.all(stored.map((s) => storage.deleteFile(s.file_path)));
      if (e.already) return res.status(409).json({ error: 'You have already filled this form' });
      throw e;
    }
    res.status(201).json({ submitted: true, next: await getFormPrompt(req.user!.id) });
  } catch (err) { fail(res, err); }
});

// POST /api/forms/:id/skip { reason } — the form stays listed, but no longer pops up
router.post('/:id/skip', authenticate, checkId, async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) return res.status(400).json({ error: 'Please give a short reason for skipping' });
    if (reason.length > 500) return res.status(400).json({ error: 'Please keep the reason under 500 characters' });
    const m = await loadFormForMember(req.params.id, req.user!.id);
    if (!m) return res.status(404).json({ error: 'Form not found' });
    if (m.response) return res.status(409).json({ error: m.response.status === 'submitted' ? 'You have already filled this form' : 'You already skipped this form' });
    if (!isOpen(m.form)) return res.status(409).json({ error: 'This form is closed' });
    await query(
      `INSERT INTO form_responses (form_id, user_id, status, skip_reason) VALUES ($1, $2, 'skipped', $3) ON CONFLICT (form_id, user_id) DO NOTHING`,
      [req.params.id, req.user!.id, reason]);
    res.json({ skipped: true, next: await getFormPrompt(req.user!.id) });
  } catch (err) { fail(res, err); }
});

export default router;
