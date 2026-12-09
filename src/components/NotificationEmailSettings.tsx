import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { api } from '../lib/api';
import { Alert } from './ui';

interface SettingsResponse {
  settings: Record<string, boolean>;
  types: { key: string; label: string }[];
  can_edit: boolean;
}

/**
 * Email notification switches for one person.
 * mode "manage": shown only when the signed-in person may change them (the server decides); each switch saves at once.
 * mode "own": the person's own settings, read-only.
 */
export default function NotificationEmailSettings({ userId, mode }: { userId: string; mode: 'manage' | 'own' }) {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get<SettingsResponse>(`/api/email-notifications/settings/${userId}`).then(({ data, error }) => {
      if (!alive) return;
      if (error) setError(mode === 'own' ? 'Could not load your email settings.' : '');
      else setData(data);
    });
    return () => { alive = false; };
  }, [userId, mode]);

  if (!data) return error ? <Alert>{error}</Alert> : null;
  if (mode === 'manage' && !data.can_edit) return null;
  const editable = mode === 'manage' && data.can_edit;
  const allOff = data.settings.all_off;

  const toggle = async (key: string) => {
    setSaving(key);
    setError('');
    setSaved(false);
    const { data: res, error } = await api.put<SettingsResponse>(`/api/email-notifications/settings/${userId}`, {
      [key]: !data.settings[key],
    });
    setSaving(null);
    if (error) setError(error.message);
    else if (res) { setData(res); setSaved(true); }
  };

  const Row = ({ k, label, strong }: { k: string; label: string; strong?: boolean }) => {
    const on = !!data.settings[k];
    const dimmed = !strong && allOff;
    // The whole row is the switch, so the tap target is full width and at least 44px tall.
    return (
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={!editable || saving !== null}
        onClick={() => toggle(k)}
        className={`w-full flex items-center justify-between gap-4 min-h-[44px] py-1 text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-default ${dimmed ? 'opacity-50' : ''}`}
      >
        <span className={`text-sm ${strong ? 'font-semibold' : ''} text-gray-800 dark:text-slate-200`}>{label}</span>
        <span
          aria-hidden
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
            on ? 'bg-blue-600' : 'bg-gray-300 dark:bg-slate-600'
          } ${saving === k ? 'animate-pulse' : ''}`}
        >
          <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
        </span>
      </button>
    );
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-gray-200 dark:border-slate-800 p-5 sm:p-6 transition-colors">
      <div className="flex items-center space-x-2 mb-1">
        <Mail className="w-5 h-5 text-blue-600 dark:text-blue-400" />
        <h2 className="text-lg font-bold text-gray-900 dark:text-slate-100">Notifications</h2>
      </div>
      <p className="text-sm text-gray-500 dark:text-slate-400 mb-3">
        {editable
          ? 'Which emails this person gets. Changes save right away. In-app notifications are always on.'
          : 'Which emails you get. Ask an administrator to change these. In-app notifications are always on.'}
      </p>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {saved && <p className="text-xs text-emerald-700 dark:text-emerald-400 mb-2" role="status">Saved</p>}
      <div className="divide-y divide-gray-100 dark:divide-slate-800">
        <Row k="all_off" label="No emails at all" strong />
        {data.types.map(t => <Row key={t.key} k={t.key} label={t.label} />)}
      </div>
      <p className="text-xs text-gray-500 dark:text-slate-400 mt-3">
        Password reset and new-account emails are always sent.
      </p>
    </div>
  );
}
