import { FormEvent, useEffect, useState } from 'react';
import { AlertTriangle, Edit2, History, Plus, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { ProjectMilestone, ProjectMilestoneStatus } from '../../types/project';
import { Button } from '../ui';

export const MILESTONE_STATUS_LABEL: Record<ProjectMilestoneStatus, string> = {
  planned: 'Planned', in_progress: 'In Progress', completed: 'Completed', delayed: 'Delayed', on_hold: 'On Hold',
};
const STATUS_STYLE: Record<ProjectMilestoneStatus, string> = {
  planned: 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-300',
  in_progress: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
  completed: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  delayed: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300',
  on_hold: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
};
const PRIORITY_STYLE: Record<string, string> = {
  critical: 'text-red-600 dark:text-red-400', high: 'text-orange-600 dark:text-orange-400',
  medium: 'text-gray-600 dark:text-slate-300', low: 'text-gray-400',
};

const fmt = (d?: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';

export function MilestoneStatusBadge({ m }: { m: Pick<ProjectMilestone, 'status' | 'is_overdue'> }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${STATUS_STYLE[m.status]}`}>{MILESTONE_STATUS_LABEL[m.status]}</span>
      {m.is_overdue && (
        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-600 text-white inline-flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" /> Overdue
        </span>
      )}
    </span>
  );
}

/**
 * Project-level (planning) milestones. Separate from work-item milestones: editing these never changes
 * any work item. Managers (admins, or members with the "manage project milestones" tick) can edit.
 */
export default function ProjectMilestones({
  projectId,
  milestones,
  canManage,
  loading,
  onChanged,
}: {
  projectId: string;
  milestones: ProjectMilestone[];
  canManage: boolean;
  loading: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<ProjectMilestone | 'new' | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);

  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 183 * 86400000).toISOString().slice(0, 10);
  const open = milestones.filter((m) => m.status !== 'completed');
  const groups = [
    { label: 'Next 3 – 6 months', items: open.filter((m) => !m.target_date || m.target_date <= horizon) },
    { label: 'Later', items: open.filter((m) => m.target_date && m.target_date > horizon) },
    { label: 'Completed', items: milestones.filter((m) => m.status === 'completed') },
  ].filter((g) => g.items.length > 0);

  const remove = async (m: ProjectMilestone) => {
    if (!window.confirm(`Delete milestone "${m.title}"?`)) return;
    const { error } = await api.delete(`/api/projects/${projectId}/milestones/${m.id}`);
    if (error) return alert(error.message || 'Failed to delete milestone');
    onChanged();
  };

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-gray-500 dark:text-slate-400">
          Planned project deliverables. These are separate from members&apos; work-item milestones.
        </p>
        {canManage && (
          <Button size="sm" onClick={() => setEditing('new')} leftIcon={<Plus className="w-3.5 h-3.5" />}>Add milestone</Button>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-gray-500 py-8 text-center">Loading milestones…</p>
      ) : milestones.length === 0 ? (
        <div className="text-center py-12 text-sm text-gray-500 dark:text-slate-400 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-gray-300 dark:border-slate-700">
          No project milestones yet.{canManage ? ' Add the deliverables planned for the next 3 – 6 months.' : ''}
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.label}>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">{g.label}</h4>
            <ol className="relative border-l border-gray-200 dark:border-slate-800 ml-2 space-y-3">
              {g.items.map((m) => (
                <li key={m.id} className="ml-5">
                  <span className={`absolute -left-[5px] mt-4 h-2.5 w-2.5 rounded-full ${m.status === 'completed' ? 'bg-emerald-500' : m.is_overdue || m.status === 'delayed' ? 'bg-red-500' : m.status === 'in_progress' ? 'bg-blue-500' : 'bg-gray-300 dark:bg-slate-600'}`} />
                  <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h5 className="text-sm font-semibold text-gray-900 dark:text-slate-100">{m.title}</h5>
                          <MilestoneStatusBadge m={m} />
                          <span className={`text-[11px] font-semibold capitalize ${PRIORITY_STYLE[m.priority]}`}>{m.priority} priority</span>
                        </div>
                        {m.description && <p className="mt-1 text-sm text-gray-600 dark:text-slate-300 whitespace-pre-wrap">{m.description}</p>}
                        <p className="mt-2 text-xs text-gray-500 dark:text-slate-400">
                          {fmt(m.planned_start)} → <span className={m.is_overdue ? 'text-red-600 dark:text-red-400 font-semibold' : ''}>{fmt(m.target_date)}</span>
                          {' · '}Responsible: <span className="text-gray-700 dark:text-slate-200">{m.responsible || '—'}</span>
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden">
                            <div className={`h-full rounded-full ${m.status === 'completed' ? 'bg-emerald-500' : 'bg-blue-600'}`} style={{ width: `${m.completion_pct}%` }} />
                          </div>
                          <span className="text-xs text-gray-600 dark:text-slate-300 w-9 text-right">{m.completion_pct}%</span>
                        </div>
                        {m.remarks && <p className="mt-2 text-xs text-gray-600 dark:text-slate-300 bg-gray-50 dark:bg-slate-800/60 rounded-md px-2.5 py-1.5">{m.remarks}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => setHistoryFor(historyFor === m.id ? null : m.id)} className="p-1.5 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-slate-200" title="History" aria-label="History">
                          <History className="w-4 h-4" />
                        </button>
                        {canManage && (
                          <>
                            <button type="button" onClick={() => setEditing(m)} className="p-1.5 rounded-md text-gray-400 hover:text-blue-600" title="Edit / update progress" aria-label="Edit milestone">
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button type="button" onClick={() => remove(m)} className="p-1.5 rounded-md text-gray-400 hover:text-red-600" title="Delete" aria-label="Delete milestone">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {historyFor === m.id && <MilestoneHistory projectId={projectId} milestoneId={m.id} />}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))
      )}
      {milestones.some((m) => m.is_overdue) && (
        <p className="text-xs text-red-600 dark:text-red-400">Overdue = target date passed and not completed (worked out automatically).</p>
      )}

      {editing && (
        <MilestoneForm
          projectId={projectId}
          milestone={editing === 'new' ? null : editing}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function MilestoneHistory({ projectId, milestoneId }: { projectId: string; milestoneId: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    api.get<any[]>(`/api/projects/${projectId}/milestones/${milestoneId}/history`).then(({ data }) => setRows(Array.isArray(data) ? data : []));
  }, [projectId, milestoneId]);
  if (!rows) return <p className="mt-3 text-xs text-gray-400">Loading history…</p>;
  const describe = (r: any) => {
    if (r.action === 'CREATE') return 'Created';
    const keys = Object.keys(r.new_value || {});
    return keys.length
      ? keys.map((k) => `${k.replace(/_/g, ' ')}: ${String(r.old_value?.[k] ?? '—').slice(0, 40)} → ${String(r.new_value[k] ?? '—').slice(0, 40)}`).join('; ')
      : 'Saved without changes';
  };
  return (
    <ul className="mt-3 border-t border-gray-100 dark:border-slate-800 pt-3 space-y-2">
      {rows.map((r, i) => (
        <li key={i} className="text-xs">
          <span className="text-gray-400">{new Date(r.performed_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
          {' · '}<span className="font-medium text-gray-700 dark:text-slate-200">{r.by_name || 'System'}</span>
          {' · '}<span className="text-gray-600 dark:text-slate-300">{describe(r)}</span>
          {r.remarks && !String(r.remarks).startsWith('Updated project milestone') && !String(r.remarks).startsWith('Added project milestone') && (
            <span className="block text-gray-500 italic">“{r.remarks}”</span>
          )}
        </li>
      ))}
      {rows.length === 0 && <li className="text-xs text-gray-400">No history recorded.</li>}
    </ul>
  );
}

function MilestoneForm({ projectId, milestone, today, onClose, onSaved }: {
  projectId: string; milestone: ProjectMilestone | null; today: string; onClose: () => void; onSaved: () => void;
}) {
  const [users, setUsers] = useState<Array<{ id: string; full_name: string }>>([]);
  const [f, setF] = useState({
    title: milestone?.title || '',
    description: milestone?.description || '',
    planned_start: milestone?.planned_start?.slice(0, 10) || today,
    target_date: milestone?.target_date?.slice(0, 10) || '',
    responsible_user_id: milestone?.responsible_user_id || '',
    priority: milestone?.priority || 'medium',
    status: milestone?.status || 'planned',
    completion_pct: milestone?.completion_pct ?? 0,
    remarks: milestone?.remarks || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<any[]>('/api/users', { order: 'full_name' }).then(({ data }) => setUsers(Array.isArray(data) ? data : []));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const body = { ...f, responsible_user_id: f.responsible_user_id || null, completion_pct: Number(f.completion_pct) };
    const { error: err } = milestone
      ? await api.put(`/api/projects/${projectId}/milestones/${milestone.id}`, body)
      : await api.post(`/api/projects/${projectId}/milestones`, body);
    setSaving(false);
    if (err) return setError(err.message || 'Failed to save milestone');
    onSaved();
  };

  const input = 'w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500';
  const label = 'block text-xs font-medium text-gray-600 dark:text-slate-300 mb-1';
  return (
    <div className="sc-overlay" role="dialog" aria-modal="true" aria-label={milestone ? 'Edit milestone' : 'Add milestone'}>
      <form onSubmit={submit} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl border border-gray-200 dark:border-slate-800">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <h3 className="text-base font-semibold text-gray-900 dark:text-slate-100">{milestone ? 'Update milestone' : 'Add project milestone'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-400 hover:text-gray-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={label} htmlFor="pm-title">Title *</label>
            <input id="pm-title" required maxLength={300} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={input} />
          </div>
          <div className="sm:col-span-2">
            <label className={label} htmlFor="pm-desc">Description</label>
            <textarea id="pm-desc" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={input} />
          </div>
          <div>
            <label className={label} htmlFor="pm-start">Planned start</label>
            <input id="pm-start" type="date" value={f.planned_start} onChange={(e) => setF({ ...f, planned_start: e.target.value })} className={input} />
          </div>
          <div>
            <label className={label} htmlFor="pm-target">Target completion *</label>
            <input id="pm-target" type="date" required min={f.planned_start || undefined} value={f.target_date} onChange={(e) => setF({ ...f, target_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className={label} htmlFor="pm-resp">Responsible person</label>
            <select id="pm-resp" value={f.responsible_user_id} onChange={(e) => setF({ ...f, responsible_user_id: e.target.value })} className={input}>
              <option value="">— Not assigned —</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="pm-priority">Priority</label>
            <select id="pm-priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as any })} className={input}>
              {['low', 'medium', 'high', 'critical'].map((p) => <option key={p} value={p} className="capitalize">{p[0].toUpperCase() + p.slice(1)}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="pm-status">Status</label>
            <select id="pm-status" value={f.status} onChange={(e) => {
              const status = e.target.value as ProjectMilestoneStatus;
              setF({ ...f, status, completion_pct: status === 'completed' ? 100 : f.completion_pct === 100 ? 90 : f.completion_pct });
            }} className={input}>
              {Object.entries(MILESTONE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="pm-pct">Completion: {f.completion_pct}%</label>
            <input id="pm-pct" type="range" min={0} max={100} step={5} disabled={f.status === 'completed'} value={f.completion_pct}
              onChange={(e) => setF({ ...f, completion_pct: Number(e.target.value) })} className="w-full mt-2" />
          </div>
          <div className="sm:col-span-2">
            <label className={label} htmlFor="pm-remarks">Progress remarks</label>
            <textarea id="pm-remarks" rows={2} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} className={input} placeholder="What changed since the last review?" />
          </div>
          {error && <p className="sm:col-span-2 text-sm text-red-600">{error}</p>}
        </div>
        <div className="px-5 py-4 border-t border-gray-200 dark:border-slate-800 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : milestone ? 'Save changes' : 'Add milestone'}</Button>
        </div>
      </form>
    </div>
  );
}
