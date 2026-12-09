import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';
import { Modal, Button, Textarea } from './ui';

/** Asks for a short reason, then records the skip. Used by the pop-up, the Forms list and the fill page. */
export function SkipFormModal({ form, onClose, onSkipped }: {
  form: { id: string; title: string } | null;
  onClose: () => void;
  onSkipped: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form) return;
    if (reason.trim().length < 3) { setError('Please write a short reason (a few words is enough).'); return; }
    setSaving(true);
    const { error: err } = await api.post(`/api/forms/${form.id}/skip`, { reason: reason.trim() });
    setSaving(false);
    if (err) { setError(err.message); return; }
    setReason('');
    onSkipped();
  };

  return (
    <Modal open={!!form} onClose={onClose} title="Skip this form" subtitle={form?.title} size="sm"
      footer={<>
        <Button variant="outline" size="lg" onClick={onClose}>Go back</Button>
        <Button variant="primary" size="lg" onClick={submit} isLoading={saving}>Skip form</Button>
      </>}>
      <Textarea label="Why are you skipping it?" value={reason} rows={3} maxLength={500}
        onChange={(e) => { setReason(e.target.value); setError(''); }} error={error}
        placeholder="e.g. Not relevant to my work" />
      <p className="text-xs text-gray-500 dark:text-slate-400 mt-2">You can still fill it later from the Forms page.</p>
    </Modal>
  );
}

/** Sign-in pop-up for the next open form, one at a time. Waits while the skills pop-up is showing. */
export default function FormReminderModal() {
  const { user, formPrompt, skillStatus, refreshFormPrompt } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [closedId, setClosedId] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);

  if (!user || !formPrompt || skillStatus?.showPopup || closedId === formPrompt.id) return null;
  if (location.pathname.startsWith('/forms')) return null;

  if (skipping) {
    return <SkipFormModal form={formPrompt} onClose={() => setSkipping(false)}
      onSkipped={async () => { setSkipping(false); await refreshFormPrompt(); }} />;
  }

  return (
    <Modal open onClose={() => setClosedId(formPrompt.id)} icon={<ClipboardList className="w-5 h-5" />}
      title="Please fill in this form" size="sm"
      footer={<>
        <Button variant="outline" size="lg" onClick={() => setSkipping(true)}>Skip</Button>
        <Button variant="primary" size="lg" onClick={() => navigate(`/forms/${formPrompt.id}`)}>Fill now</Button>
      </>}>
      <p className="text-base font-semibold text-gray-900 dark:text-slate-100 break-words">{formPrompt.title}</p>
      <p className="text-sm text-gray-500 dark:text-slate-400 mt-1">It only takes a few minutes. If it does not apply to you, choose Skip and tell us why.</p>
    </Modal>
  );
}
