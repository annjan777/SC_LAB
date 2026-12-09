import { useEffect, useMemo, useState } from 'react';
import PersonSelect from '../PersonSelect';
import { Info, Trash2, UserPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../ui';

const TICKS = [
  { key: 'can_view', label: 'View project', hint: 'Project appears in their My Projects. Required for every other tick.' },
  { key: 'can_view_overview', label: 'Overview & info', hint: 'Overview, dates, category and project milestones.' },
  { key: 'can_view_team_funding', label: 'Team & funding', hint: 'Team list, PI / POC, funding agency and payroll.' },
  { key: 'can_submit_progress', label: 'Submit progress', hint: 'File their own work items and milestones under this project.' },
  { key: 'can_manage_milestones', label: 'Manage milestones', hint: 'Add and update project-level milestones.' },
  { key: 'can_manage_access', label: 'Manage access', hint: 'Change who is mapped to this project and their ticks.' },
] as const;
type TickKey = (typeof TICKS)[number]['key'];
type Member = { user_id: string; full_name: string; email: string; department?: string | null } & Record<TickKey, boolean>;

const DEFAULTS: Record<TickKey, boolean> = {
  can_view: true, can_view_overview: true, can_view_team_funding: false,
  can_submit_progress: true, can_manage_milestones: false, can_manage_access: false,
};

/**
 * Who is mapped to a project and what each person may see or do there. Saving also updates the
 * project's team list (lab members), so the team and the access list never disagree.
 */
export default function ProjectAccessPanel({ projectId, onSaved }: { projectId: string; onSaved?: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [users, setUsers] = useState<Array<{ id: string; full_name: string; email: string; department?: string }>>([]);
  const [adding, setAdding] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    const { data, error } = await api.get<Member[]>(`/api/projects/${projectId}/members`);
    if (error) setMessage({ ok: false, text: error.message || 'Could not load access' });
    setMembers(Array.isArray(data) ? data : []);
    setDirty(false);
  };
  useEffect(() => {
    setMembers(null);
    setMessage(null);
    load();
    api.get<any[]>('/api/users', { order: 'full_name' }).then(({ data }) => setUsers(Array.isArray(data) ? data : []));
  }, [projectId]);

  const available = useMemo(() => users.filter((u) => !members?.some((m) => m.user_id === u.id)), [users, members]);

  const toggle = (uid: string, key: TickKey) => {
    setMembers((prev) => prev!.map((m) => {
      if (m.user_id !== uid) return m;
      const next = { ...m, [key]: !m[key] };
      // Without "view project" nothing else applies; turning on anything else turns view on.
      if (key === 'can_view' && !next.can_view) TICKS.forEach((t) => { (next as any)[t.key] = false; });
      if (key !== 'can_view' && next[key]) next.can_view = true;
      return next;
    }));
    setDirty(true);
  };

  const add = () => {
    const u = users.find((x) => x.id === adding);
    if (!u) return;
    setMembers((prev) => [...(prev || []), { user_id: u.id, full_name: u.full_name, email: u.email, department: u.department, ...DEFAULTS }]);
    setAdding('');
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const { error } = await api.put(`/api/projects/${projectId}/members`, {
      members: members!.map((m) => ({ user_id: m.user_id, ...Object.fromEntries(TICKS.map((t) => [t.key, m[t.key]])) })),
    });
    setSaving(false);
    if (error) return setMessage({ ok: false, text: error.message || 'Failed to save access' });
    setMessage({ ok: true, text: 'Access saved.' });
    await load();
    onSaved?.();
  };

  if (!members) return <p className="text-sm text-gray-500 py-6 text-center">Loading access…</p>;

  return (
    <section className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl">
      <div className="px-4 py-3 border-b border-gray-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">Project access</h3>
          <p className="text-xs text-gray-500 dark:text-slate-400">Mapped members see this project in My Projects. Global permissions from Settings still apply.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-[220px]">
            <PersonSelect value={adding} onChange={setAdding} ariaLabel="Add a lab member" placeholder="Add a lab member…"
              options={available.map((u) => ({ value: u.id, label: u.full_name }))}
              className="w-full px-2 py-1.5 text-sm rounded-md border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-800 dark:text-slate-100" />
          </div>
          <Button size="sm" variant="outline" onClick={add} disabled={!adding} leftIcon={<UserPlus className="w-3.5 h-3.5" />}>Add</Button>
        </div>
      </div>

      {members.length === 0 ? (
        <p className="px-4 py-8 text-sm text-center text-gray-500 dark:text-slate-400">No lab members mapped to this project yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400 border-b border-gray-100 dark:border-slate-800">
                <th className="text-left font-medium px-4 py-2">Member</th>
                {TICKS.map((t) => (
                  <th key={t.key} className="font-medium px-2 py-2 text-center whitespace-nowrap" title={t.hint}>
                    <span className="inline-flex items-center gap-1">{t.label}<Info className="w-3 h-3 opacity-60" /></span>
                  </th>
                ))}
                <th className="px-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-gray-900 dark:text-slate-100">{m.full_name}</div>
                    <div className="text-[11px] text-gray-500 dark:text-slate-400">{m.email}</div>
                  </td>
                  {TICKS.map((t) => (
                    <td key={t.key} className="px-2 py-2.5 text-center">
                      <input type="checkbox" checked={m[t.key]} onChange={() => toggle(m.user_id, t.key)}
                        aria-label={`${t.label} for ${m.full_name}`} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                    </td>
                  ))}
                  <td className="px-2 py-2.5 text-right">
                    <button type="button" onClick={() => { setMembers((prev) => prev!.filter((x) => x.user_id !== m.user_id)); setDirty(true); }}
                      className="p-1.5 text-gray-400 hover:text-red-600" title="Remove from project" aria-label={`Remove ${m.full_name}`}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="px-4 py-3 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-3">
        <span className={`text-xs ${message ? (message.ok ? 'text-emerald-600' : 'text-red-600') : 'text-gray-400'}`}>
          {message?.text || (dirty ? 'Unsaved changes' : 'Removing someone revokes their access to this project.')}
        </span>
        <div className="flex gap-2">
          {dirty && <Button size="sm" variant="ghost" onClick={load}>Discard</Button>}
          <Button size="sm" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save access'}</Button>
        </div>
      </div>
    </section>
  );
}
