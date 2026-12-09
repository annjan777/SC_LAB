import type { ReactNode } from 'react';
import { Paperclip } from 'lucide-react';
import { getStoredToken } from '../../lib/api';

export type QuestionType =
  | 'short_text' | 'long_text' | 'multiple_choice' | 'checkboxes' | 'dropdown'
  | 'date' | 'time' | 'number' | 'file' | 'linear_scale';

export interface FormQuestion {
  id: string;
  type: QuestionType;
  title: string;
  help_text?: string | null;
  required: boolean;
  options: string[];
  settings: { min?: number; max?: number; minLabel?: string; maxLabel?: string };
  has_answers?: boolean;
}

export interface StoredAnswer { answer_id: string; value: any; file_name?: string | null }

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  short_text: 'Short answer',
  long_text: 'Paragraph',
  multiple_choice: 'Multiple choice',
  checkboxes: 'Checkboxes',
  dropdown: 'Dropdown',
  date: 'Date',
  time: 'Time',
  number: 'Number',
  file: 'File upload',
  linear_scale: 'Linear scale',
};

export const FILE_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png';
export const FILE_MAX_BYTES = 10 * 1024 * 1024;

export function scaleRange(q: FormQuestion): number[] {
  const min = q.settings?.min ?? 1;
  const max = q.settings?.max ?? 5;
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** Link to a stored file answer; the server accepts ?token= on download paths and checks who may see it. */
export function answerFileUrl(answerId: string): string {
  return `/api/forms/answers/${answerId}/download?token=${encodeURIComponent(getStoredToken() || '')}`;
}

const box = 'w-full min-h-[44px] px-3.5 py-2.5 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 text-base sm:text-sm rounded-lg border border-gray-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-70';
const choiceRow = 'flex items-center gap-3 min-h-[44px] px-3 rounded-lg border border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 cursor-pointer';

/**
 * One question as members see it. `value` is the typed answer; for file questions it is the chosen File.
 * With `readOnly`, shows the stored answer instead of inputs.
 */
export default function FormQuestionField({
  question: q, value, onChange, error, readOnly, stored,
}: {
  question: FormQuestion;
  value: any;
  onChange: (v: any) => void;
  error?: string;
  readOnly?: boolean;
  stored?: StoredAnswer;
}) {
  const inputId = `q-${q.id}`;
  const label = (
    <div className="mb-2">
      <label htmlFor={inputId} className="block text-base font-semibold text-gray-900 dark:text-slate-100">
        {q.title}{q.required && <span className="text-red-600 dark:text-red-400" aria-label="required"> *</span>}
      </label>
      {q.help_text && <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">{q.help_text}</p>}
    </div>
  );

  if (readOnly) {
    let shown: ReactNode = <span className="text-gray-400 dark:text-slate-500">No answer</span>;
    if (q.type === 'file' && stored?.file_name) {
      shown = (
        <a href={answerFileUrl(stored.answer_id)} className="inline-flex items-center gap-2 text-blue-600 dark:text-blue-400 underline">
          <Paperclip className="w-4 h-4" />{stored.file_name}
        </a>
      );
    } else if (stored && stored.value !== null && stored.value !== undefined && stored.value !== '') {
      shown = Array.isArray(stored.value) ? stored.value.join(', ') : String(stored.value);
    }
    return (
      <div className="py-4 border-b border-gray-100 dark:border-slate-800 last:border-0">
        {label}
        <div className="text-sm text-gray-800 dark:text-slate-200 whitespace-pre-wrap break-words">{shown}</div>
      </div>
    );
  }

  let input: ReactNode;
  switch (q.type) {
    case 'short_text':
      input = <input id={inputId} type="text" maxLength={500} className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'long_text':
      input = <textarea id={inputId} rows={4} maxLength={5000} className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'number':
      input = <input id={inputId} type="number" inputMode="decimal" className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'date':
      input = <input id={inputId} type="date" className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'time':
      input = <input id={inputId} type="time" className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'dropdown':
      input = (
        <select id={inputId} className={box} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
      break;
    case 'multiple_choice':
      input = (
        <div role="radiogroup" aria-labelledby={inputId} className="space-y-2">
          {q.options.map((o) => (
            <label key={o} className={choiceRow}>
              <input type="radio" name={inputId} className="w-5 h-5 accent-blue-600" checked={value === o} onChange={() => onChange(o)} />
              <span className="text-sm text-gray-800 dark:text-slate-200">{o}</span>
            </label>
          ))}
        </div>
      );
      break;
    case 'checkboxes': {
      const list: string[] = Array.isArray(value) ? value : [];
      input = (
        <div className="space-y-2">
          {q.options.map((o) => (
            <label key={o} className={choiceRow}>
              <input type="checkbox" className="w-5 h-5 accent-blue-600" checked={list.includes(o)}
                onChange={(e) => onChange(e.target.checked ? [...list, o] : list.filter((x) => x !== o))} />
              <span className="text-sm text-gray-800 dark:text-slate-200">{o}</span>
            </label>
          ))}
        </div>
      );
      break;
    }
    case 'linear_scale':
      input = (
        <div>
          <div role="radiogroup" className="flex flex-wrap gap-2">
            {scaleRange(q).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(n)}
                className={`w-11 h-11 rounded-lg border text-sm font-semibold transition ${value === n
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white dark:bg-slate-800 border-gray-300 dark:border-slate-700 text-gray-800 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700'}`}>
                {n}
              </button>
            ))}
          </div>
          {(q.settings?.minLabel || q.settings?.maxLabel) && (
            <div className="flex justify-between text-xs text-gray-500 dark:text-slate-400 mt-1.5">
              <span>{q.settings?.min ?? 1} = {q.settings?.minLabel || '—'}</span>
              <span>{q.settings?.max ?? 5} = {q.settings?.maxLabel || '—'}</span>
            </div>
          )}
        </div>
      );
      break;
    case 'file':
      input = (
        <div>
          <input id={inputId} type="file" accept={FILE_ACCEPT}
            className="block w-full text-sm text-gray-700 dark:text-slate-300 file:mr-3 file:min-h-[44px] file:px-4 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 dark:file:bg-blue-950 dark:file:text-blue-300 file:font-semibold"
            onChange={(e) => onChange(e.target.files?.[0] || null)} />
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-1">PDF, Word, Excel, JPG or PNG, up to 10 MB.</p>
        </div>
      );
      break;
  }

  return (
    <div className="py-4 border-b border-gray-100 dark:border-slate-800 last:border-0">
      {label}
      {input}
      {error && <p role="alert" className="mt-1.5 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

/** Same rules as the server, so people see what to fix before sending. */
export function checkAnswers(questions: FormQuestion[], answers: Record<string, any>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const v = answers[q.id];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
    if (empty) { if (q.required) errors[q.id] = q.type === 'file' ? 'Please attach a file' : 'This question is required'; continue; }
    if (q.type === 'file' && v instanceof File) {
      const ext = v.name.toLowerCase().slice(v.name.lastIndexOf('.'));
      if (!FILE_ACCEPT.split(',').includes(ext)) errors[q.id] = 'Files must be PDF, Word, Excel, JPG or PNG';
      else if (v.size > FILE_MAX_BYTES) errors[q.id] = 'The file must be 10 MB or smaller';
    }
    if (q.type === 'number' && !Number.isFinite(Number(v))) errors[q.id] = 'Please enter a number';
  }
  return errors;
}
