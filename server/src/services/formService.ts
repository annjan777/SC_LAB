import { query } from '../config/database.js';

/** Bootstrap super admin seeded by initAdmin — stored with user_role 'admin' (see routes/backup.ts). */
export const BOOTSTRAP_SUPER_ADMIN_ID = '00000000-0000-0000-0000-000000000001';

export const QUESTION_TYPES = [
  'short_text', 'long_text', 'multiple_choice', 'checkboxes', 'dropdown',
  'date', 'time', 'number', 'file', 'linear_scale',
] as const;
export type QuestionType = typeof QUESTION_TYPES[number];
export const CHOICE_TYPES: string[] = ['multiple_choice', 'checkboxes', 'dropdown'];

export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_ALLOWED_EXT = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png'];
export const FILE_ALLOWED_MIME = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/jpeg',
  'image/png',
];

export function isFormAdmin(user: { id: string; user_role: string }): boolean {
  return user.user_role === 'admin' || user.user_role === 'super_admin' || user.id === BOOTSTRAP_SUPER_ADMIN_ID;
}

/**
 * SQL condition: profile alias `up` belongs to the audience of form alias `f`.
 * Super admins are never in an audience, even when picked by name or role.
 */
export const IN_AUDIENCE_SQL = `
  up.is_active = true
  AND up.user_role <> 'super_admin'
  AND up.id <> '${BOOTSTRAP_SUPER_ADMIN_ID}'
  AND (f.audience_all OR EXISTS (
    SELECT 1 FROM form_audience fa
    WHERE fa.form_id = f.id AND (fa.user_id = up.id OR (fa.role_id IS NOT NULL AND fa.role_id = up.role_id))
  ))`;

export const IS_OPEN_SQL = `(NOT f.is_closed AND (f.deadline IS NULL OR f.deadline > now()))`;

export function isOpen(form: { is_closed: boolean; deadline: string | Date | null }): boolean {
  return !form.is_closed && (!form.deadline || new Date(form.deadline).getTime() > Date.now());
}

export async function isUserInAudience(formId: string, userId: string): Promise<boolean> {
  const r = await query(
    `SELECT 1 FROM forms f JOIN user_profiles up ON up.id = $2 WHERE f.id = $1 AND ${IN_AUDIENCE_SQL}`,
    [formId, userId]
  );
  return r.rows.length > 0;
}

/** Oldest open form this user must still fill or skip, for the sign-in pop-up (one at a time). */
export async function getFormPrompt(userId: string): Promise<{ id: string; title: string } | null> {
  try {
    const r = await query(
      `SELECT f.id, f.title FROM forms f JOIN user_profiles up ON up.id = $1
       WHERE ${IS_OPEN_SQL} AND ${IN_AUDIENCE_SQL}
         AND NOT EXISTS (SELECT 1 FROM form_responses r WHERE r.form_id = f.id AND r.user_id = $1)
       ORDER BY f.deadline NULLS LAST, f.created_at
       LIMIT 1`,
      [userId]
    );
    return r.rows[0] || null;
  } catch (err: any) {
    console.error('[FORMS] prompt lookup failed:', err.message);
    return null;
  }
}

export interface QuestionInput {
  id?: string;
  type: string;
  title: string;
  help_text?: string | null;
  required?: boolean;
  options?: string[];
  settings?: Record<string, any>;
}

/** Normalises and checks one question from the builder. Returns an error message or the clean question. */
export function cleanQuestion(q: any, index: number): { error: string } | { question: QuestionInput } {
  const n = index + 1;
  if (!q || typeof q !== 'object') return { error: `Question ${n} is invalid` };
  if (!QUESTION_TYPES.includes(q.type)) return { error: `Question ${n} has an unknown type` };
  const title = String(q.title || '').trim();
  if (!title) return { error: `Question ${n} needs a title` };
  if (title.length > 500) return { error: `Question ${n} title is too long` };
  const out: QuestionInput = {
    id: typeof q.id === 'string' && q.id ? q.id : undefined,
    type: q.type,
    title,
    help_text: q.help_text ? String(q.help_text).trim().slice(0, 1000) : null,
    required: !!q.required,
    options: [],
    settings: {},
  };
  if (CHOICE_TYPES.includes(q.type)) {
    const opts = (Array.isArray(q.options) ? q.options : []).map((o: any) => String(o ?? '').trim()).filter(Boolean);
    if (opts.length < 1) return { error: `Question ${n} needs at least one option` };
    if (new Set(opts).size !== opts.length) return { error: `Question ${n} has duplicate options` };
    out.options = opts.slice(0, 100);
  }
  if (q.type === 'linear_scale') {
    const min = Number(q.settings?.min ?? 1);
    const max = Number(q.settings?.max ?? 5);
    if (![0, 1].includes(min) || !Number.isInteger(max) || max < 2 || max > 10) {
      return { error: `Question ${n}: scale must start at 0 or 1 and end between 2 and 10` };
    }
    out.settings = {
      min, max,
      minLabel: q.settings?.minLabel ? String(q.settings.minLabel).slice(0, 50) : '',
      maxLabel: q.settings?.maxLabel ? String(q.settings.maxLabel).slice(0, 50) : '',
    };
  }
  return { question: out };
}

function isEmpty(v: any): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
}

/**
 * Checks answers against the questions. `answers` maps question id → value; `fileQuestionIds` is the set of
 * file questions that came with an upload. Returns per-question errors and the values to store.
 */
export function validateAnswers(
  questions: Array<{ id: string; type: string; title: string; required: boolean; options: any; settings: any }>,
  answers: Record<string, any>,
  fileQuestionIds: Set<string>
): { errors: Record<string, string>; values: Array<{ question_id: string; value: any }> } {
  const errors: Record<string, string> = {};
  const values: Array<{ question_id: string; value: any }> = [];
  for (const q of questions) {
    if (q.type === 'file') {
      if (q.required && !fileQuestionIds.has(q.id)) errors[q.id] = 'Please attach a file';
      continue;
    }
    let v = answers?.[q.id];
    if (typeof v === 'string') v = v.trim();
    if (isEmpty(v)) {
      if (q.required) errors[q.id] = 'This question is required';
      continue;
    }
    const opts: string[] = Array.isArray(q.options) ? q.options : [];
    switch (q.type) {
      case 'short_text':
      case 'long_text': {
        const max = q.type === 'short_text' ? 500 : 5000;
        if (typeof v !== 'string') errors[q.id] = 'Please type an answer';
        else if (v.length > max) errors[q.id] = `Please keep this under ${max} characters`;
        break;
      }
      case 'multiple_choice':
      case 'dropdown':
        if (typeof v !== 'string' || !opts.includes(v)) errors[q.id] = 'Please choose one of the options';
        break;
      case 'checkboxes':
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !opts.includes(x))) errors[q.id] = 'Please choose from the options';
        else v = [...new Set(v)];
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) errors[q.id] = 'Please enter a valid date';
        break;
      case 'time':
        if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) errors[q.id] = 'Please enter a valid time';
        break;
      case 'number': {
        const num = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(num)) errors[q.id] = 'Please enter a number';
        else v = num;
        break;
      }
      case 'linear_scale': {
        const num = Number(v);
        const min = Number(q.settings?.min ?? 1);
        const max = Number(q.settings?.max ?? 5);
        if (!Number.isInteger(num) || num < min || num > max) errors[q.id] = `Please pick a value from ${min} to ${max}`;
        else v = num;
        break;
      }
    }
    if (!errors[q.id]) values.push({ question_id: q.id, value: v });
  }
  return { errors, values };
}

/** CSV cell: quoted, and neutralised so a spreadsheet does not run it as a formula. */
export function csvCell(val: unknown): string {
  let s = val === null || val === undefined ? '' : String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function answerText(type: string, value: any, fileName?: string | null): string {
  if (type === 'file') return fileName || '';
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join('; ');
  return String(value);
}
