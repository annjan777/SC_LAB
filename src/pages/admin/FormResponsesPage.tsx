import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { ArrowLeft, Bell, Download, FileSpreadsheet, Paperclip } from 'lucide-react';
import { api, getStoredToken } from '../../lib/api';
import { Card, Button, Alert, StatusBadge } from '../../components/ui';
import { FormQuestion, StoredAnswer, answerFileUrl, scaleRange } from '../../components/forms/FormQuestionField';
import { formatDeadline } from '../FormsPage';
import { useIsFormAdmin } from './AdminFormsPage';

interface Row {
  user_id: string;
  full_name: string | null;
  email: string;
  status: 'submitted' | 'skipped' | 'pending';
  skip_reason: string | null;
  submitted_at: string | null;
  answers: Record<string, StoredAnswer>;
}
interface Table { form: { id: string; title: string; questions: FormQuestion[] }; rows: Row[] }

const STATUS = {
  submitted: { label: 'Filled', variant: 'emerald' as const },
  skipped: { label: 'Skipped', variant: 'gray' as const },
  pending: { label: 'Not yet', variant: 'amber' as const },
};

function text(q: FormQuestion, a?: StoredAnswer) {
  if (!a) return '';
  if (q.type === 'file') return a.file_name || '';
  return Array.isArray(a.value) ? a.value.join('; ') : a.value === null || a.value === undefined ? '' : String(a.value);
}

/** Simple bar chart (no chart library in the app): one bar per option or scale value. */
function Bars({ q, rows }: { q: FormQuestion; rows: Row[] }) {
  const choices = q.type === 'linear_scale' ? scaleRange(q).map(String) : q.options;
  const counts = new Map(choices.map((c) => [c, 0]));
  let answered = 0;
  for (const r of rows) {
    const v = r.answers[q.id]?.value;
    if (v === undefined || v === null) continue;
    answered++;
    for (const x of Array.isArray(v) ? v : [v]) if (counts.has(String(x))) counts.set(String(x), counts.get(String(x))! + 1);
  }
  const max = Math.max(1, ...counts.values());
  return (
    <Card className="p-4">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100 break-words">{q.title}</h3>
      <p className="text-xs text-gray-500 dark:text-slate-400 mb-3">{answered} {answered === 1 ? 'answer' : 'answers'}{q.type === 'checkboxes' ? ' (several choices allowed)' : ''}</p>
      <div className="space-y-1.5">
        {choices.map((c) => {
          const n = counts.get(c) || 0;
          return (
            <div key={c} className="grid grid-cols-[minmax(0,8rem)_1fr_2rem] items-center gap-2 text-sm">
              <span className="truncate text-gray-700 dark:text-slate-300" title={c}>{c}</span>
              <div className="h-5 rounded bg-gray-100 dark:bg-slate-800 overflow-hidden" role="img" aria-label={`${c}: ${n}`}>
                <div className="h-full bg-blue-600 rounded" style={{ width: `${(n / max) * 100}%` }} />
              </div>
              <span className="text-right tabular-nums text-gray-700 dark:text-slate-300">{n}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export default function FormResponsesPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isAdmin = useIsFormAdmin();
  const [data, setData] = useState<Table | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reminding, setReminding] = useState(false);

  const load = useCallback(async () => {
    const { data: d, error: err } = await api.get<Table>(`/api/forms/admin/${id}/responses`);
    if (err) setError(err.message);
    setData(d);
  }, [id]);
  useEffect(() => { if (isAdmin) load(); }, [isAdmin, load]);

  if (!isAdmin) return <Navigate to="/forms" replace />;

  const back = <Button variant="ghost" size="lg" leftIcon={<ArrowLeft className="w-4 h-4" />} onClick={() => navigate('/forms/admin')} className="-ml-2 mb-3">All forms</Button>;
  if (!data) return <div>{back}{error ? <Alert>{error}</Alert> : <p className="text-gray-500 dark:text-slate-400">Loading responses…</p>}</div>;

  const { form, rows } = data;
  const filled = rows.filter((r) => r.status === 'submitted');
  const skipped = rows.filter((r) => r.status === 'skipped');
  const pending = rows.filter((r) => r.status === 'pending');
  const fileName = form.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'form';

  const remind = async () => {
    setReminding(true);
    const { data: d, error: err } = await api.post<{ reminded: number }>(`/api/forms/admin/${form.id}/remind`);
    setReminding(false);
    if (err) setError(err.message);
    else setNotice(`Reminder sent to ${d?.reminded ?? 0} ${d?.reminded === 1 ? 'person' : 'people'} in SC Lab notifications.`);
  };

  const downloadCsv = async () => {
    const token = getStoredToken();
    const res = await fetch(`/api/forms/admin/${form.id}/csv`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) { setError('Could not download the CSV. Please try again.'); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName}_responses.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadXlsx = () => {
    const header = ['Name', 'Email', 'Status', 'Submitted at', 'Skip reason', ...form.questions.map((q) => q.title)];
    const body = rows.map((r) => [
      r.full_name || '', r.email, STATUS[r.status].label, r.submitted_at ? formatDeadline(r.submitted_at) : '', r.skip_reason || '',
      ...form.questions.map((q) => text(q, r.answers[q.id])),
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
    ws['!cols'] = header.map((h) => ({ wch: Math.min(Math.max(h.length + 4, 16), 40) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Responses');
    XLSX.writeFile(wb, `${fileName}_responses.xlsx`);
  };

  const charted = form.questions.filter((q) => ['multiple_choice', 'checkboxes', 'dropdown', 'linear_scale'].includes(q.type));

  return (
    <div>
      {back}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100 break-words">{form.title}</h1>
          <p className="text-sm text-gray-600 dark:text-slate-400 mt-0.5">
            <strong>{filled.length}</strong> filled · <strong>{skipped.length}</strong> skipped · <strong>{pending.length}</strong> not yet responded
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2 shrink-0">
          <Button size="lg" leftIcon={<Bell className="w-4 h-4" />} onClick={remind} isLoading={reminding} disabled={pending.length === 0} className="col-span-2 sm:col-span-1">
            Remind {pending.length || ''}
          </Button>
          <Button variant="outline" size="lg" leftIcon={<Download className="w-4 h-4" />} onClick={downloadCsv}>CSV</Button>
          <Button variant="outline" size="lg" leftIcon={<FileSpreadsheet className="w-4 h-4" />} onClick={downloadXlsx}>Excel</Button>
        </div>
      </div>
      {error && <div className="mb-3"><Alert onClose={() => setError('')}>{error}</Alert></div>}
      {notice && <div className="mb-3"><Alert variant="success" onClose={() => setNotice('')}>{notice}</Alert></div>}

      {charted.length > 0 && filled.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 mb-5">
          {charted.map((q) => <Bars key={q.id} q={q} rows={filled} />)}
        </div>
      )}

      <Card className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 dark:bg-slate-800/60 text-left text-xs font-semibold text-gray-600 dark:text-slate-300">
            <tr>
              <th className="px-3 py-2.5 sticky left-0 bg-gray-50 dark:bg-slate-800">Person</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 whitespace-nowrap">Submitted</th>
              <th className="px-3 py-2.5">Skip reason</th>
              {form.questions.map((q) => <th key={q.id} className="px-3 py-2.5 min-w-[10rem]">{q.title}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
            {rows.map((r) => (
              <tr key={r.user_id} className="align-top">
                <td className="px-3 py-2.5 sticky left-0 bg-white dark:bg-slate-900">
                  <div className="font-medium text-gray-900 dark:text-slate-100">{r.full_name || r.email}</div>
                  <div className="text-xs text-gray-500 dark:text-slate-400">{r.email}</div>
                </td>
                <td className="px-3 py-2.5"><StatusBadge status={r.status} label={STATUS[r.status].label} variant={STATUS[r.status].variant} /></td>
                <td className="px-3 py-2.5 whitespace-nowrap text-gray-600 dark:text-slate-400">{r.submitted_at ? formatDeadline(r.submitted_at) : ''}</td>
                <td className="px-3 py-2.5 text-gray-700 dark:text-slate-300">{r.skip_reason}</td>
                {form.questions.map((q) => {
                  const a = r.answers[q.id];
                  return (
                    <td key={q.id} className="px-3 py-2.5 text-gray-800 dark:text-slate-200 whitespace-pre-wrap break-words max-w-xs">
                      {q.type === 'file' && a?.file_name
                        ? <a href={answerFileUrl(a.answer_id)} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 underline"><Paperclip className="w-3.5 h-3.5" />{a.file_name}</a>
                        : text(q, a)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4 + form.questions.length} className="px-3 py-6 text-center text-gray-500 dark:text-slate-400">Nobody is in this form's audience yet.</td></tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
