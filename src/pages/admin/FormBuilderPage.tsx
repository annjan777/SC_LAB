import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowUp, ArrowDown, GripVertical, Plus, Trash2, X, Eye, Pencil } from 'lucide-react';
import { api } from '../../lib/api';
import { Card, Button, Input, Textarea, Select, Alert } from '../../components/ui';
import PersonSelect from '../../components/PersonSelect';
import FormQuestionField, { FormQuestion, QuestionType, QUESTION_TYPE_LABELS } from '../../components/forms/FormQuestionField';
import { FormBody } from '../FormFillPage';
import { useIsFormAdmin } from './AdminFormsPage';

type DraftQuestion = Omit<FormQuestion, 'id'> & { id?: string; key: string };

const CHOICE: QuestionType[] = ['multiple_choice', 'checkboxes', 'dropdown'];
let keySeq = 0;
const newKey = () => `k${++keySeq}`;

function blankQuestion(type: QuestionType = 'short_text'): DraftQuestion {
  return { key: newKey(), type, title: '', help_text: '', required: false, options: CHOICE.includes(type) ? ['Option 1'] : [], settings: type === 'linear_scale' ? { min: 1, max: 5 } : {} };
}

/** ISO time → value for <input type="datetime-local"> in the browser's time zone. */
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const SUPER_ADMIN_ID = '00000000-0000-0000-0000-000000000001';

export default function FormBuilderPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const isAdmin = useIsFormAdmin();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deadline, setDeadline] = useState('');
  const [audience, setAudience] = useState<{ all: boolean; roleIds: string[]; userIds: string[] }>({ all: true, roleIds: [], userIds: [] });
  const [questions, setQuestions] = useState<DraftQuestion[]>([blankQuestion()]);
  const [responseTotal, setResponseTotal] = useState(0);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [people, setPeople] = useState<{ id: string; full_name: string; email: string; user_role: string }[]>([]);
  const [preview, setPreview] = useState(search.get('preview') === '1');
  const [previewValues, setPreviewValues] = useState<Record<string, any>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!id);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    api.get('/api/forms/admin/roles').then(({ data }) => setRoles(data || []));
    api.get('/api/users', { order: 'full_name' }).then(({ data }) => setPeople(Array.isArray(data) ? data : []));
    if (!id) return;
    api.get(`/api/forms/admin/${id}`).then(({ data, error: err }) => {
      setLoading(false);
      if (err || !data) { setError(err?.message || 'Form not found'); return; }
      setTitle(data.title);
      setDescription(data.description || '');
      setDeadline(toLocalInput(data.deadline));
      setAudience(data.audience);
      setResponseTotal(data.response_total);
      setQuestions(data.questions.map((q: FormQuestion) => ({ ...q, help_text: q.help_text || '', key: newKey() })));
    });
  }, [id, isAdmin]);

  // Super admins are never asked to fill forms, so they are not offered here.
  const personOptions = useMemo(() => people
    .filter((p) => p.user_role !== 'super_admin' && p.id !== SUPER_ADMIN_ID && !audience.userIds.includes(p.id))
    .map((p) => ({ value: p.id, label: p.full_name || p.email, detail: p.email })), [people, audience.userIds]);
  const nameOf = (uid: string) => { const p = people.find((x) => x.id === uid); return p ? (p.full_name || p.email) : 'Unknown person'; };

  if (!isAdmin) return <Navigate to="/forms" replace />;

  const update = (i: number, patch: Partial<DraftQuestion>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (from: number, to: number) => setQuestions((qs) => {
    if (to < 0 || to >= qs.length || from === to) return qs;
    const next = [...qs];
    const [q] = next.splice(from, 1);
    next.splice(to, 0, q);
    return next;
  });
  const changeType = (i: number, type: QuestionType) => {
    const q = questions[i];
    update(i, {
      type,
      options: CHOICE.includes(type) ? (q.options.length ? q.options : ['Option 1']) : [],
      settings: type === 'linear_scale' ? { min: 1, max: 5, ...q.settings } : {},
    });
  };

  const save = async () => {
    setError('');
    if (!title.trim()) { setError('Please give the form a title.'); return; }
    if (!audience.all && !audience.roleIds.length && !audience.userIds.length) { setError('Choose who should fill this form.'); return; }
    const untitled = questions.findIndex((q) => !q.title.trim());
    if (untitled >= 0) { setError(`Question ${untitled + 1} needs a title.`); return; }
    setSaving(true);
    const body = {
      title, description, audience,
      deadline: deadline ? new Date(deadline).toISOString() : null,
      questions: questions.map(({ key, has_answers, ...q }) => q),
    };
    const { error: err } = id ? await api.put(`/api/forms/admin/${id}`, body) : await api.post('/api/forms/admin', body);
    setSaving(false);
    if (err) { setError(err.message); window.scrollTo({ top: 0 }); return; }
    navigate('/forms/admin');
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
      <Button variant="ghost" size="lg" leftIcon={<ArrowLeft className="w-4 h-4" />} onClick={() => navigate('/forms/admin')} className="-ml-2">All forms</Button>
      <div className="flex gap-2">
        <Button variant="outline" size="lg" leftIcon={preview ? <Pencil className="w-4 h-4" /> : <Eye className="w-4 h-4" />} onClick={() => setPreview(!preview)}>
          {preview ? 'Back to editing' : 'Preview'}
        </Button>
        <Button size="lg" onClick={save} isLoading={saving}>{id ? 'Save changes' : 'Create form'}</Button>
      </div>
    </div>
  );

  if (loading) return <div className="py-10 text-center text-gray-500 dark:text-slate-400">Loading form…</div>;

  if (preview) {
    return (
      <div className="max-w-2xl mx-auto">
        {header}
        <div className="mb-3"><Alert variant="info">Preview: this is what members see. Answers here are not saved.</Alert></div>
        <FormBody title={title || 'Untitled form'} description={description} deadline={deadline ? new Date(deadline).toISOString() : null}>
          {questions.map((q) => (
            <FormQuestionField key={q.key} question={{ ...q, id: q.key } as FormQuestion} value={previewValues[q.key]}
              onChange={(v) => setPreviewValues((p) => ({ ...p, [q.key]: v }))} />
          ))}
        </FormBody>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto">
      {header}
      {error && <div className="mb-4"><Alert onClose={() => setError('')}>{error}</Alert></div>}
      {responseTotal > 0 && (
        <div className="mb-4"><Alert variant="info">This form already has {responseTotal} {responseTotal === 1 ? 'response' : 'responses'}. You can edit wording, but questions that already have answers cannot be deleted or change type.</Alert></div>
      )}

      <Card className="p-4 sm:p-5 space-y-4">
        <Input label="Form title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className="h-11" />
        <Textarea label="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        <div className="sm:w-72">
          <Input label="Deadline (optional)" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="h-11" />
        </div>
      </Card>

      <Card className="p-4 sm:p-5 mt-4">
        <h2 className="text-base font-semibold text-gray-900 dark:text-slate-100">Who should fill it?</h2>
        <p className="text-xs text-gray-500 dark:text-slate-400 mb-3">Super admins are never asked to fill forms.</p>
        <label className="flex items-center gap-3 min-h-[44px]">
          <input type="checkbox" className="w-5 h-5 accent-blue-600" checked={audience.all} onChange={(e) => setAudience({ ...audience, all: e.target.checked })} />
          <span className="text-sm font-medium text-gray-800 dark:text-slate-200">Everyone in the lab</span>
        </label>
        {!audience.all && (
          <div className="space-y-4 mt-2">
            <div>
              <p className="text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1.5">Roles</p>
              <div className="flex flex-wrap gap-2">
                {roles.map((r) => {
                  const on = audience.roleIds.includes(r.id);
                  return (
                    <button key={r.id} type="button" aria-pressed={on}
                      onClick={() => setAudience({ ...audience, roleIds: on ? audience.roleIds.filter((x) => x !== r.id) : [...audience.roleIds, r.id] })}
                      className={`min-h-[44px] px-4 rounded-full border text-sm font-medium capitalize ${on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white dark:bg-slate-800 border-gray-300 dark:border-slate-700 text-gray-700 dark:text-slate-200'}`}>
                      {r.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1.5">People</p>
              <PersonSelect options={personOptions} value="" placeholder="Add a person…" ariaLabel="Add a person"
                onChange={(v) => v && setAudience({ ...audience, userIds: [...audience.userIds, v] })} />
              {audience.userIds.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {audience.userIds.map((uid) => (
                    <span key={uid} className="inline-flex items-center gap-1 pl-3 pr-1 min-h-[36px] rounded-full bg-blue-50 dark:bg-blue-950/50 text-sm text-blue-800 dark:text-blue-200">
                      {nameOf(uid)}
                      <button type="button" aria-label={`Remove ${nameOf(uid)}`} className="p-2 rounded-full hover:bg-blue-100 dark:hover:bg-blue-900"
                        onClick={() => setAudience({ ...audience, userIds: audience.userIds.filter((x) => x !== uid) })}>
                        <X className="w-4 h-4" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      <div className="space-y-3 mt-4">
        {questions.map((q, i) => (
          <Card key={q.key} className={`p-4 sm:p-5 ${dragIndex === i ? 'opacity-50' : ''}`}
            onDragOver={(e) => { if (dragIndex !== null) e.preventDefault(); }}
            onDrop={() => { if (dragIndex !== null) move(dragIndex, i); setDragIndex(null); }}>
            <div className="flex items-center gap-2 mb-3">
              <span draggable onDragStart={() => setDragIndex(i)} onDragEnd={() => setDragIndex(null)}
                className="hidden sm:inline-flex p-2 -ml-2 cursor-grab text-gray-400" title="Drag to reorder" aria-hidden>
                <GripVertical className="w-5 h-5" />
              </span>
              <span className="text-sm font-semibold text-gray-500 dark:text-slate-400">Question {i + 1}</span>
              <div className="ml-auto flex gap-1">
                <Button variant="ghost" size="lg" className="w-11 px-0" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp className="w-4 h-4" /></Button>
                <Button variant="ghost" size="lg" className="w-11 px-0" aria-label="Move down" disabled={i === questions.length - 1} onClick={() => move(i, i + 1)}><ArrowDown className="w-4 h-4" /></Button>
                <Button variant="ghost" size="lg" className="w-11 px-0 text-red-600 dark:text-red-400" aria-label="Delete question"
                  disabled={q.has_answers || questions.length === 1}
                  title={q.has_answers ? 'This question has answers and cannot be deleted' : undefined}
                  onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></Button>
              </div>
            </div>
            <div className="grid sm:grid-cols-[1fr_12rem] gap-3">
              <Input label="Question" value={q.title} onChange={(e) => update(i, { title: e.target.value })} maxLength={500} className="h-11" />
              <Select label="Type" value={q.type} disabled={q.has_answers} className="h-11" onChange={(e) => changeType(i, e.target.value as QuestionType)}>
                {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
              </Select>
            </div>
            <div className="mt-3">
              <Input label="Help text (optional)" value={q.help_text || ''} onChange={(e) => update(i, { help_text: e.target.value })} maxLength={1000} className="h-11" />
            </div>

            {CHOICE.includes(q.type) && (
              <div className="mt-3 space-y-2">
                <p className="text-xs font-semibold text-gray-700 dark:text-slate-300">Options</p>
                {q.options.map((o, oi) => (
                  <div key={oi} className="flex gap-2">
                    <Input aria-label={`Option ${oi + 1}`} value={o} className="h-11"
                      onChange={(e) => update(i, { options: q.options.map((x, xi) => (xi === oi ? e.target.value : x)) })} />
                    <Button variant="ghost" size="lg" className="w-11 px-0 shrink-0" aria-label={`Remove option ${oi + 1}`} disabled={q.options.length === 1}
                      onClick={() => update(i, { options: q.options.filter((_, xi) => xi !== oi) })}><X className="w-4 h-4" /></Button>
                  </div>
                ))}
                <Button variant="outline" size="lg" leftIcon={<Plus className="w-4 h-4" />} onClick={() => update(i, { options: [...q.options, `Option ${q.options.length + 1}`] })}>Add option</Button>
              </div>
            )}

            {q.type === 'linear_scale' && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Select label="From" value={q.settings.min ?? 1} className="h-11" onChange={(e) => update(i, { settings: { ...q.settings, min: Number(e.target.value) } })}>
                  <option value={0}>0</option><option value={1}>1</option>
                </Select>
                <Select label="To" value={q.settings.max ?? 5} className="h-11" onChange={(e) => update(i, { settings: { ...q.settings, max: Number(e.target.value) } })}>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
                <Input label="Label for lowest (optional)" value={q.settings.minLabel || ''} maxLength={50} className="h-11" placeholder="e.g. Poor"
                  onChange={(e) => update(i, { settings: { ...q.settings, minLabel: e.target.value } })} />
                <Input label="Label for highest (optional)" value={q.settings.maxLabel || ''} maxLength={50} className="h-11" placeholder="e.g. Excellent"
                  onChange={(e) => update(i, { settings: { ...q.settings, maxLabel: e.target.value } })} />
              </div>
            )}

            {q.type === 'file' && <p className="mt-3 text-xs text-gray-500 dark:text-slate-400">Members can attach one PDF, Word, Excel, JPG or PNG file up to 10 MB.</p>}

            <label className="flex items-center gap-3 min-h-[44px] mt-2">
              <input type="checkbox" className="w-5 h-5 accent-blue-600" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} />
              <span className="text-sm text-gray-800 dark:text-slate-200">Required</span>
            </label>
          </Card>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row gap-2 mt-4">
        <Button variant="outline" size="lg" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setQuestions((qs) => [...qs, blankQuestion()])}>Add question</Button>
        <Button size="lg" className="sm:ml-auto" onClick={save} isLoading={saving}>{id ? 'Save changes' : 'Create form'}</Button>
      </div>
    </div>
  );
}
