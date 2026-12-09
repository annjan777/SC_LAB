import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ClipboardList, Plus, Pencil, Eye, BarChart3, Lock, Unlock, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { PageHeader, Card, Button, EmptyState, Alert, StatusBadge, Modal } from '../../components/ui';
import { formatDeadline } from '../FormsPage';

interface AdminForm {
  id: string;
  title: string;
  audience_all: boolean;
  deadline: string | null;
  is_closed: boolean;
  is_open: boolean;
  audience_count: number;
  submitted_count: number;
  skipped_count: number;
  role_names: string[];
  people_count: number;
}

export function useIsFormAdmin() {
  const { profile, user } = useAuth();
  return profile?.user_role === 'admin' || profile?.user_role === 'super_admin' || user?.id === '00000000-0000-0000-0000-000000000001';
}

function audienceText(f: AdminForm) {
  if (f.audience_all) return 'Everyone';
  const parts = [...f.role_names.map((r) => `Role: ${r}`)];
  if (f.people_count) parts.push(`${f.people_count} ${f.people_count === 1 ? 'person' : 'people'}`);
  return parts.join(' · ');
}

export default function AdminFormsPage() {
  const isAdmin = useIsFormAdmin();
  const navigate = useNavigate();
  const [forms, setForms] = useState<AdminForm[] | null>(null);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<AdminForm | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await api.get<AdminForm[]>('/api/forms/admin/list');
    if (err) setError(err.message);
    setForms(data || []);
  }, []);
  useEffect(() => { if (isAdmin) load(); }, [isAdmin, load]);

  if (!isAdmin) return <Navigate to="/forms" replace />;

  const toggle = async (f: AdminForm) => {
    const { error: err } = await api.post(`/api/forms/admin/${f.id}/status`, { closed: !f.is_closed });
    if (err) setError(err.message); else load();
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    const { error: err } = await api.delete(`/api/forms/admin/${deleting.id}`);
    setBusy(false);
    if (err) setError(err.message);
    setDeleting(null);
    load();
  };

  return (
    <div>
      <PageHeader title="Manage forms" subtitle="Build forms for lab members and see their answers."
        action={<Button size="lg" leftIcon={<Plus className="w-4 h-4" />} onClick={() => navigate('/forms/admin/new')}>New form</Button>} />
      {error && <div className="mb-4"><Alert onClose={() => setError('')}>{error}</Alert></div>}
      {forms && forms.length === 0 && (
        <EmptyState icon={ClipboardList} title="No forms yet" description="Create a form and choose who should fill it."
          actionText="New form" onAction={() => navigate('/forms/admin/new')} />
      )}
      <div className="space-y-3">
        {forms?.map((f) => (
          <Card key={f.id} className="p-4">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-gray-900 dark:text-slate-100 break-words">{f.title}</h2>
                  {f.is_open
                    ? <StatusBadge status="open" label="Open" variant="emerald" />
                    : <StatusBadge status="closed" label={f.is_closed ? 'Closed' : 'Past deadline'} variant="slate" />}
                </div>
                <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">
                  {audienceText(f)}{f.deadline ? ` · Due ${formatDeadline(f.deadline)}` : ''}
                </p>
                <p className="text-sm text-gray-700 dark:text-slate-300 mt-0.5">
                  <strong>{f.submitted_count}</strong> of {f.audience_count} filled{f.skipped_count ? ` · ${f.skipped_count} skipped` : ''}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 shrink-0">
                <Button variant="primary" size="lg" leftIcon={<BarChart3 className="w-4 h-4" />} onClick={() => navigate(`/forms/admin/${f.id}/responses`)}>Responses</Button>
                <Button variant="outline" size="lg" leftIcon={<Pencil className="w-4 h-4" />} onClick={() => navigate(`/forms/admin/${f.id}/edit`)}>Edit</Button>
                <Button variant="outline" size="lg" leftIcon={<Eye className="w-4 h-4" />} onClick={() => navigate(`/forms/admin/${f.id}/edit?preview=1`)}>Preview</Button>
                <Button variant="outline" size="lg" leftIcon={f.is_closed ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />} onClick={() => toggle(f)}>
                  {f.is_closed ? 'Reopen' : 'Close'}
                </Button>
                <Button variant="ghost" size="lg" className="text-red-600 dark:text-red-400" leftIcon={<Trash2 className="w-4 h-4" />} onClick={() => setDeleting(f)}>Delete</Button>
              </div>
            </div>
          </Card>
        ))}
      </div>
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title={`Delete “${deleting?.title}”?`} size="sm"
        footer={<>
          <Button variant="outline" size="lg" onClick={() => setDeleting(null)}>Keep form</Button>
          <Button variant="danger" size="lg" onClick={remove} isLoading={busy}>Delete “{deleting?.title}”</Button>
        </>}>
        <p className="text-sm text-gray-700 dark:text-slate-300">
          This permanently removes the form and {deleting?.submitted_count ? `all ${deleting.submitted_count} responses` : 'any responses'}, including uploaded files. This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
