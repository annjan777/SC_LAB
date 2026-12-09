import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Button, PageContainer, PageHeader } from '../components/ui';

interface LeaveView {
  id: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  approved_at: string | null;
  admin_remarks: string | null;
  applicant_name: string | null;
  decided_by_name: string | null;
}
interface Lookup { action: 'approve' | 'reject'; leave: LeaveView; usable: boolean; reason: 'decided' | 'used' | 'expired' | null }

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : '');

/** Opened from the Approve / Reject buttons in a leave email. Confirms the decision; never decides on load. */
export default function LeaveDecisionPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [info, setInfo] = useState<Lookup | null>(null);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [justDecided, setJustDecided] = useState(false);

  useEffect(() => {
    api.post<Lookup>('/api/email-notifications/leave-decision/lookup', { token }).then(({ data, error }) => {
      if (error) setError(error.message);
      else setInfo(data);
      setLoading(false);
    });
  }, [token]);

  const confirm = async () => {
    if (!info) return;
    if (info.action === 'reject' && !remarks.trim()) {
      setError('Please write a reason for rejecting.');
      return;
    }
    setSaving(true);
    setError('');
    const { data, error } = await api.post<{ decided: boolean; leave: LeaveView }>('/api/email-notifications/leave-decision', { token, remarks });
    setSaving(false);
    if (error) { setError(error.message); return; }
    if (data) {
      setInfo({ ...info, leave: data.leave, usable: false, reason: 'decided' });
      setJustDecided(data.decided);
    }
  };

  const leave = info?.leave;
  const approve = info?.action === 'approve';
  const dates = leave ? (leave.from_date === leave.to_date ? leave.from_date : `${leave.from_date} to ${leave.to_date}`) : '';

  return (
    <PageContainer>
      <div className="max-w-xl mx-auto space-y-4">
      <PageHeader title="Leave decision" subtitle="Confirm the decision you chose in the email." />

      {loading && <p className="text-sm text-gray-500 dark:text-slate-400">Loading…</p>}
      {error && <Alert>{error}</Alert>}

      {leave && (
        <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-gray-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-gray-500 dark:text-slate-400">Applicant</dt>
            <dd className="font-medium text-gray-900 dark:text-slate-100">{leave.applicant_name || '—'}</dd>
            <dt className="text-gray-500 dark:text-slate-400">Leave type</dt>
            <dd className="text-gray-900 dark:text-slate-100">{cap(leave.leave_type)}</dd>
            <dt className="text-gray-500 dark:text-slate-400">Dates</dt>
            <dd className="text-gray-900 dark:text-slate-100">{dates}</dd>
            {leave.reason && (<>
              <dt className="text-gray-500 dark:text-slate-400">Reason</dt>
              <dd className="text-gray-900 dark:text-slate-100 whitespace-pre-wrap">{leave.reason}</dd>
            </>)}
          </dl>

          {leave.status !== 'pending' ? (
            <Alert variant={justDecided ? 'success' : 'info'}>
              {justDecided ? 'Done. ' : 'This leave was already decided. '}
              It was <strong>{leave.status}</strong>
              {leave.decided_by_name ? <> by {leave.decided_by_name}</> : null}
              {leave.approved_at ? <> on {new Date(leave.approved_at).toLocaleString()}</> : null}.
              {leave.admin_remarks ? <> Remarks: {leave.admin_remarks}</> : null}
              {justDecided ? ' The applicant has been told.' : ''}
            </Alert>
          ) : !info?.usable ? (
            <Alert variant="info">
              {info?.reason === 'expired' ? 'This link has expired.' : 'This link has already been used.'}{' '}
              You can still decide from the <Link to="/admin/leaves" className="underline font-medium">Leaves page</Link>.
            </Alert>
          ) : (
            <>
              <div>
                <label htmlFor="leave-remarks" className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1">
                  {approve ? 'Remark (optional)' : 'Reason for rejecting (required)'}
                </label>
                <textarea
                  id="leave-remarks"
                  rows={3}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="sc-field w-full"
                  placeholder={approve ? '' : 'e.g. Overlaps the lab audit week'}
                />
              </div>
              <Button
                size="lg"
                variant={approve ? 'success' : 'danger'}
                className="w-full h-14 text-lg"
                isLoading={saving}
                leftIcon={approve ? <CheckCircle2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
                onClick={confirm}
              >
                {approve ? 'Approve leave' : 'Reject leave'}
              </Button>
            </>
          )}
        </div>
      )}
      </div>
    </PageContainer>
  );
}
