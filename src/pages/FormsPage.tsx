import { useCallback, useEffect, useState } from 'react';
import { Routes, Route, useNavigate } from 'react-router-dom';
import { ClipboardList, Settings2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { PageHeader, Card, Button, EmptyState, Alert, StatusBadge } from '../components/ui';
import { SkipFormModal } from '../components/FormReminderModal';
import FormFillPage from './FormFillPage';
import AdminFormsPage from './admin/AdminFormsPage';
import FormBuilderPage from './admin/FormBuilderPage';
import FormResponsesPage from './admin/FormResponsesPage';

interface MyForm {
  id: string;
  title: string;
  description: string | null;
  deadline: string | null;
  is_open: boolean;
  status: 'to_fill' | 'filled' | 'skipped';
  submitted_at: string | null;
  skip_reason: string | null;
}

const STATUS = {
  to_fill: { label: 'To fill', variant: 'amber' as const },
  filled: { label: 'Filled', variant: 'emerald' as const },
  skipped: { label: 'Skipped', variant: 'gray' as const },
};

export function formatDeadline(d: string | null) {
  return d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
}

function MyFormsPage() {
  const { profile, refreshFormPrompt } = useAuth();
  const navigate = useNavigate();
  const [forms, setForms] = useState<MyForm[] | null>(null);
  const [error, setError] = useState('');
  const [skipping, setSkipping] = useState<MyForm | null>(null);
  const isAdmin = profile?.user_role === 'admin' || profile?.user_role === 'super_admin';

  const load = useCallback(async () => {
    const { data, error: err } = await api.get<MyForm[]>('/api/forms/mine');
    if (err) setError(err.message);
    setForms(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <PageHeader title="Forms" subtitle="Forms the lab has asked you to fill in."
        action={isAdmin ? <Button variant="outline" size="lg" leftIcon={<Settings2 className="w-4 h-4" />} onClick={() => navigate('/forms/admin')}>Manage forms</Button> : undefined} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {forms && forms.length === 0 && (
        <EmptyState icon={ClipboardList} title="No forms for you right now" description="When the lab sends you a form, it will show up here." />
      )}
      <div className="space-y-3">
        {forms?.map((f) => (
          <Card key={f.id} className="p-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-gray-900 dark:text-slate-100 break-words">{f.title}</h2>
                  <StatusBadge status={f.status} label={STATUS[f.status].label} variant={STATUS[f.status].variant} />
                  {!f.is_open && <StatusBadge status="closed" label="Closed" variant="slate" />}
                </div>
                {f.deadline && <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">Due {formatDeadline(f.deadline)}</p>}
                {f.status === 'skipped' && f.skip_reason && <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">You skipped: {f.skip_reason}</p>}
              </div>
              <div className="flex gap-2 shrink-0">
                {f.status === 'filled' && <Button variant="outline" size="lg" className="flex-1" onClick={() => navigate(`/forms/${f.id}`)}>View answers</Button>}
                {f.status !== 'filled' && f.is_open && (
                  <>
                    {f.status === 'to_fill' && <Button variant="ghost" size="lg" onClick={() => setSkipping(f)}>Skip</Button>}
                    <Button size="lg" className="flex-1" onClick={() => navigate(`/forms/${f.id}`)}>Fill now</Button>
                  </>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      <SkipFormModal form={skipping} onClose={() => setSkipping(null)}
        onSkipped={() => { setSkipping(null); load(); refreshFormPrompt(); }} />
    </div>
  );
}

/** Everything under /forms: the member list and fill view, and the admin builder and responses. */
export default function FormsPage() {
  return (
    <Routes>
      <Route index element={<MyFormsPage />} />
      <Route path="admin" element={<AdminFormsPage />} />
      <Route path="admin/new" element={<FormBuilderPage />} />
      <Route path="admin/:id/edit" element={<FormBuilderPage />} />
      <Route path="admin/:id/responses" element={<FormResponsesPage />} />
      <Route path=":id" element={<FormFillPage />} />
    </Routes>
  );
}
