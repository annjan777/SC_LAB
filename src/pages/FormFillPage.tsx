import { ReactNode, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { api, getStoredToken } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Card, Button, Alert } from '../components/ui';
import FormQuestionField, { FormQuestion, StoredAnswer, checkAnswers } from '../components/forms/FormQuestionField';
import { SkipFormModal } from '../components/FormReminderModal';
import { formatDeadline } from './FormsPage';

interface FillData {
  form: { id: string; title: string; description: string | null; deadline: string | null; is_open: boolean; questions: FormQuestion[] };
  response: { status: 'submitted' | 'skipped'; skip_reason: string | null; submitted_at: string | null } | null;
  answers: Record<string, StoredAnswer>;
}

/** Shows the questions one per row on every screen size, then the answers read-only once sent. */
export function FormBody({ title, description, deadline, children }: { title: string; description?: string | null; deadline?: string | null; children: ReactNode }) {
  return (
    <Card className="p-4 sm:p-6">
      <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-slate-100 break-words">{title}</h1>
      {description && <p className="text-sm text-gray-600 dark:text-slate-400 mt-1 whitespace-pre-wrap">{description}</p>}
      {deadline && <p className="text-sm text-gray-500 dark:text-slate-400 mt-1">Due {formatDeadline(deadline)}</p>}
      <p className="text-xs text-gray-500 dark:text-slate-400 mt-2"><span className="text-red-600 dark:text-red-400">*</span> Required</p>
      <div className="mt-2">{children}</div>
    </Card>
  );
}

export default function FormFillPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { refreshFormPrompt } = useAuth();
  const [data, setData] = useState<FillData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [values, setValues] = useState<Record<string, any>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [skipping, setSkipping] = useState(false);

  useEffect(() => {
    api.get<FillData>(`/api/forms/${id}`).then(({ data: d, error }) => {
      if (error) setLoadError(error.message === 'Form not found' ? 'This form is not available to you.' : error.message);
      setData(d);
    });
  }, [id]);

  const showErrors = (errs: Record<string, string>) => {
    setErrors(errs);
    const first = data?.form.questions.find((q) => errs[q.id]);
    if (first) document.getElementById(`q-${first.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const submit = async () => {
    if (!data) return;
    const errs = checkAnswers(data.form.questions, values);
    if (Object.keys(errs).length) { setSubmitError('Some answers need attention. See the messages in red.'); showErrors(errs); return; }
    const fd = new FormData();
    const plain: Record<string, any> = {};
    for (const q of data.form.questions) {
      const v = values[q.id];
      if (q.type === 'file') { if (v instanceof File) fd.append(`file_${q.id}`, v); }
      else if (v !== undefined) plain[q.id] = v;
    }
    fd.append('answers', JSON.stringify(plain));
    setSaving(true);
    setSubmitError('');
    // Not api.upload: field errors come back in the JSON body, which request() drops on errors.
    const res = await fetch(`/api/forms/${data.form.id}/respond`, {
      method: 'POST', body: fd, headers: { Authorization: `Bearer ${getStoredToken() || ''}` },
    }).catch(() => null);
    const json = await res?.json().catch(() => null);
    setSaving(false);
    if (!res || !res.ok) {
      setSubmitError(json?.error || 'Could not send your answers. Please check your connection and try again.');
      if (json?.fieldErrors) showErrors(json.fieldErrors);
      return;
    }
    setDone(true);
    refreshFormPrompt();
    window.scrollTo({ top: 0 });
  };

  const back = (
    <Button variant="ghost" size="lg" leftIcon={<ArrowLeft className="w-4 h-4" />} onClick={() => navigate('/forms')} className="mb-3 -ml-2">
      All forms
    </Button>
  );

  if (loadError) return <div className="max-w-2xl mx-auto">{back}<Alert>{loadError}</Alert></div>;
  if (!data) return <div className="max-w-2xl mx-auto py-10 text-center text-gray-500 dark:text-slate-400">Loading form…</div>;

  const { form, response, answers } = data;

  if (done) {
    return (
      <div className="max-w-2xl mx-auto">
        <Card className="p-6 text-center">
          <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
          <h1 className="text-xl font-bold text-gray-900 dark:text-slate-100 mt-3">Thank you!</h1>
          <p className="text-sm text-gray-600 dark:text-slate-400 mt-1">Your answers to “{form.title}” were sent.</p>
          <Button size="lg" className="mt-5" onClick={() => navigate('/forms')}>Back to forms</Button>
        </Card>
      </div>
    );
  }

  if (response?.status === 'submitted') {
    return (
      <div className="max-w-2xl mx-auto">
        {back}
        <div className="mb-3"><Alert variant="success">You filled this form{response.submitted_at ? ` on ${formatDeadline(response.submitted_at)}` : ''}. Your answers are shown below.</Alert></div>
        <FormBody title={form.title} description={form.description}>
          {form.questions.map((q) => <FormQuestionField key={q.id} question={q} value={null} onChange={() => {}} readOnly stored={answers[q.id]} />)}
        </FormBody>
      </div>
    );
  }

  if (!form.is_open) {
    return <div className="max-w-2xl mx-auto">{back}<Alert variant="info">“{form.title}” is closed and no longer accepts answers.</Alert></div>;
  }

  return (
    <div className="max-w-2xl mx-auto">
      {back}
      {response?.status === 'skipped' && <div className="mb-3"><Alert variant="info">You skipped this form earlier. You can still fill it in now.</Alert></div>}
      <FormBody title={form.title} description={form.description} deadline={form.deadline}>
        {form.questions.map((q) => (
          <FormQuestionField key={q.id} question={q} value={values[q.id]} error={errors[q.id]}
            onChange={(v) => { setValues((p) => ({ ...p, [q.id]: v })); setErrors((p) => { const n = { ...p }; delete n[q.id]; return n; }); }} />
        ))}
      </FormBody>
      {submitError && <div className="mt-3"><Alert>{submitError}</Alert></div>}
      <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end mt-4">
        {!response && <Button variant="outline" size="lg" onClick={() => setSkipping(true)}>Skip this form</Button>}
        <Button size="lg" onClick={submit} isLoading={saving}>Send answers</Button>
      </div>
      <SkipFormModal form={skipping ? form : null} onClose={() => setSkipping(false)}
        onSkipped={() => { setSkipping(false); refreshFormPrompt(); navigate('/forms'); }} />
    </div>
  );
}
