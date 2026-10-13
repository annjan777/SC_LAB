import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Flag, FolderKanban, RefreshCw, RotateCcw, Search, Users } from 'lucide-react';
import { api } from '../../lib/api';
import WorkDetailPane from '../../components/WorkDetailPane';
import { MILESTONE_STATUS_LABEL } from '../../components/projects/ProjectMilestones';
import { ProjectMilestoneStatus } from '../../types/project';

interface PProject {
  id: string; project_title: string; project_code: string | null; tracker_id: string; status: string; rag_status: string;
  closing_date: string | null; work_items: number; work_milestones: number; work_milestones_done: number;
  plan_total: number; plan_done: number; plan_overdue: number; member_count: number;
}
interface PMember { id: string; full_name: string; department: string | null; designation: string | null }
interface PWork {
  id: string; issue_key: string; work_title: string; project_id: string | null; project_name: string; user_id: string;
  priority: string; admin_status: string; start_date: string | null; end_date: string | null; last_update: string | null;
  milestones: number; milestones_done: number; milestones_delayed: number; pct: number;
}
interface PPlan { id: string; project_id: string; title: string; status: ProjectMilestoneStatus; completion_pct: number; target_date: string | null; is_overdue: boolean; responsible: string | null }
interface PRecent { id: string; project_id: string; author_name: string; message: string; created_at: string; source_type: string; reopened_at: string | null; source_work_id: string | null }
interface Payload { projects: PProject[]; members: PMember[]; mapping: { project_id: string; user_id: string }[]; works: PWork[]; plan_milestones: PPlan[]; recent: PRecent[] }

const ratio = (d: number, t: number) => (t ? Math.round((d / t) * 100) : null);
const isDone = (w: PWork) => ['completed', 'approved'].includes(w.admin_status) || (w.milestones > 0 && w.milestones_done === w.milestones);
const fmt = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '—');
const ago = (iso: string) => {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600000);
  return h < 1 ? 'just now' : h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

function Meter({ done, total, tone = 'bg-blue-600' }: { done: number; total: number; tone?: string }) {
  const p = ratio(done, total);
  return (
    <div className="flex items-center gap-2" title={total ? `${done} of ${total} milestones completed` : 'No milestones yet'}>
      <div className="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden"><div className={`h-full rounded-full ${tone}`} style={{ width: `${p ?? 0}%` }} /></div>
      <span className="text-[11px] text-gray-600 dark:text-slate-300 w-14 text-right">{p === null ? '—' : `${done}/${total}`}</span>
    </div>
  );
}

/**
 * Admin monitoring of execution. Progress everywhere = completed work milestones / all work milestones
 * (work items without milestones are listed but do not move the ratio); plan = project milestones.
 */
export default function ProjectProgressPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'user' | 'project'>('project');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [memberFilter, setMemberFilter] = useState<string | null>(null);
  const [workId, setWorkId] = useState<string | null>(null);
  const [step, setStep] = useState<'list' | 'middle' | 'detail'>('list');

  const load = async () => {
    const { data: d, error: err } = await api.get<Payload>('/api/project-progress');
    if (err || !d) setError(err?.message || 'Could not load project progress');
    else {
      setError('');
      setData(d);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const worksBy = useMemo(() => {
    const byUser = new Map<string, PWork[]>();
    const byProject = new Map<string, PWork[]>();
    (data?.works || []).forEach((w) => {
      byUser.set(w.user_id, [...(byUser.get(w.user_id) || []), w]);
      if (w.project_id) byProject.set(w.project_id, [...(byProject.get(w.project_id) || []), w]);
    });
    return { byUser, byProject };
  }, [data]);

  const memberName = useMemo(() => new Map((data?.members || []).map((m) => [m.id, m.full_name])), [data]);
  const projectName = useMemo(() => new Map((data?.projects || []).map((p) => [p.id, p.project_title])), [data]);

  const list = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    if (mode === 'project') {
      return data.projects
        .filter((p) => !q || `${p.project_title} ${p.project_code || ''} ${p.tracker_id}`.toLowerCase().includes(q))
        .map((p) => ({ id: p.id, title: p.project_title, sub: `${p.project_code || p.tracker_id} · ${p.status} · ${p.member_count} mapped`, done: p.work_milestones_done, total: p.work_milestones }));
    }
    return data.members
      .filter((m) => !q || `${m.full_name} ${m.department || ''}`.toLowerCase().includes(q))
      .map((m) => {
        const ws = worksBy.byUser.get(m.id) || [];
        return { id: m.id, title: m.full_name, sub: `${m.department || m.designation || '—'} · ${ws.length} work item${ws.length === 1 ? '' : 's'}`,
          done: ws.reduce((s, w) => s + w.milestones_done, 0), total: ws.reduce((s, w) => s + w.milestones, 0) };
      });
  }, [data, mode, search, worksBy]);

  useEffect(() => {
    if (data && (!selected || !list.some((x) => x.id === selected))) setSelected(list[0]?.id ?? null);
  }, [list, data]);

  const switchMode = (m: 'user' | 'project') => {
    setMode(m);
    setSelected(null);
    setMemberFilter(null);
    setWorkId(null);
    setSearch('');
    setStep('list');
  };

  const middleWorks: PWork[] = !data || !selected ? [] : mode === 'user'
    ? worksBy.byUser.get(selected) || []
    : (worksBy.byProject.get(selected) || []).filter((w) => !memberFilter || w.user_id === memberFilter);
  const work = data?.works.find((w) => w.id === workId) || null;
  const panel = 'flex-col min-h-0 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden';

  return (
    <div className="flex flex-col gap-4 xl:h-[calc(100vh-70px-6rem)]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">Project Progress</h1>
          <p className="text-sm text-gray-500 dark:text-slate-400">Review execution user-wise or project-wise. Progress = completed work milestones out of all work milestones.</p>
        </div>
        <div className="flex items-center gap-2">
          <div role="tablist" className="inline-flex rounded-lg border border-gray-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900">
            {(['project', 'user'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)}
                className={`px-3 py-1.5 text-sm font-medium rounded-md inline-flex items-center gap-1.5 ${mode === m ? 'bg-blue-600 text-white' : 'text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800'}`}>
                {m === 'project' ? <FolderKanban className="w-4 h-4" /> : <Users className="w-4 h-4" />}
                {m === 'project' ? 'Project-wise' : 'User-wise'}
              </button>
            ))}
          </div>
          <button type="button" onClick={load} aria-label="Refresh" title="Refresh" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {!data && !error && <p className="text-sm text-gray-500 py-10 text-center">Loading…</p>}

      {data && (
        <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[280px_minmax(320px,420px)_1fr] gap-4">
          {/* Panel 1: projects or members */}
          <aside className={`${step === 'list' ? 'flex' : 'hidden xl:flex'} ${panel} max-h-[75vh] xl:max-h-none`}>
            <div className="p-3 border-b border-gray-200 dark:border-slate-800">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={mode === 'project' ? 'Search projects…' : 'Search members…'}
                  aria-label="Search" className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
            </div>
            <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800">
              {list.length === 0 && <li className="p-6 text-center text-sm text-gray-500">Nothing to show.</li>}
              {list.map((x) => (
                <li key={x.id}>
                  <button type="button" aria-current={x.id === selected} onClick={() => { setSelected(x.id); setMemberFilter(null); setWorkId(null); setStep('middle'); }}
                    className={`w-full text-left px-3 py-2.5 border-l-[3px] ${x.id === selected ? 'border-l-blue-600 bg-blue-50/70 dark:bg-blue-950/30' : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}>
                    <p className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate">{x.title}</p>
                    <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">{x.sub}</p>
                    <div className="mt-1.5"><Meter done={x.done} total={x.total} /></div>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {/* Panel 2: project or member summary + work items */}
          <section className={`${step === 'middle' ? 'flex' : 'hidden xl:flex'} ${panel} max-h-[80vh] xl:max-h-none`}>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <button type="button" onClick={() => setStep('list')} className="xl:hidden m-3 inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400">
                <ArrowLeft className="h-4 w-4" /> {mode === 'project' ? 'Projects' : 'Members'}
              </button>
              {selected && mode === 'project' && (
                <ProjectSummary
                  project={data.projects.find((p) => p.id === selected)!}
                  works={worksBy.byProject.get(selected) || []}
                  mapped={data.mapping.filter((m) => m.project_id === selected).map((m) => m.user_id)}
                  plan={data.plan_milestones.filter((m) => m.project_id === selected)}
                  recent={data.recent.filter((r) => r.project_id === selected).slice(0, 6)}
                  memberName={memberName}
                  memberFilter={memberFilter}
                  onMember={(id) => setMemberFilter(memberFilter === id ? null : id)}
                />
              )}
              {selected && mode === 'user' && (
                <MemberSummary member={data.members.find((m) => m.id === selected)!} works={middleWorks} projectName={projectName} />
              )}
              <div className="px-4 pb-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">
                  Work entries{memberFilter ? ` · ${memberName.get(memberFilter)}` : ''} ({middleWorks.length})
                </h3>
                {middleWorks.length === 0 ? (
                  <p className="text-sm text-gray-500 py-4">No work entries.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {middleWorks.map((w) => (
                      <li key={w.id}>
                        <button type="button" onClick={() => { setWorkId(w.id); setStep('detail'); }} aria-current={w.id === workId}
                          className={`w-full text-left rounded-lg border px-3 py-2 ${w.id === workId ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30' : 'border-gray-200 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}>
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="font-mono text-gray-400">{w.issue_key}</span>
                            <span className="text-gray-500 dark:text-slate-400 truncate">{mode === 'project' ? memberName.get(w.user_id) : w.project_id ? projectName.get(w.project_id) : `${w.project_name} (not linked)`}</span>
                            <span className={`ml-auto font-semibold ${isDone(w) ? 'text-emerald-600' : w.milestones_delayed ? 'text-red-600' : 'text-blue-600'}`}>
                              {isDone(w) ? 'Completed' : w.milestones_delayed ? 'Delayed' : 'Pending'}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-gray-900 dark:text-slate-100 truncate">{w.work_title}</p>
                          <div className="mt-1"><Meter done={w.milestones_done} total={w.milestones} tone={isDone(w) ? 'bg-emerald-500' : 'bg-blue-600'} /></div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          {/* Panel 3: the work entry */}
          <section className={`${step === 'detail' ? 'block' : 'hidden xl:block'} min-h-0 min-w-0`}>
            <WorkDetailPane
              work={work ? { id: work.id, issue_key: work.issue_key, work_title: work.work_title, project_name: work.project_name, completion_percentage: work.pct, end_date: work.end_date ?? undefined } : null}
              onChanged={load}
              onDeleted={() => { setWorkId(null); setStep('middle'); load(); }}
              onBack={() => setStep('middle')}
              emptyText="Select a work entry to inspect it."
            />
          </section>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-gray-200 dark:border-slate-800 px-3 py-2">
      <p className={`text-lg font-bold leading-tight ${tone || 'text-gray-900 dark:text-slate-100'}`}>{value}</p>
      <p className="text-[11px] text-gray-500 dark:text-slate-400">{label}</p>
    </div>
  );
}

function ProjectSummary({ project, works, mapped, plan, recent, memberName, memberFilter, onMember }: {
  project: PProject; works: PWork[]; mapped: string[]; plan: PPlan[]; recent: PRecent[];
  memberName: Map<string, string>; memberFilter: string | null; onMember: (id: string) => void;
}) {
  // Mapped members plus anyone who filed work under the project.
  const ids = Array.from(new Set([...mapped, ...works.map((w) => w.user_id)]));
  const people = ids.map((id) => {
    const ws = works.filter((w) => w.user_id === id);
    return { id, name: memberName.get(id) || 'Member', items: ws.length, done: ws.reduce((s, w) => s + w.milestones_done, 0), total: ws.reduce((s, w) => s + w.milestones, 0), mapped: mapped.includes(id) };
  }).sort((a, b) => b.items - a.items || a.name.localeCompare(b.name));
  const wp = ratio(project.work_milestones_done, project.work_milestones);
  const pp = ratio(project.plan_done, project.plan_total);
  return (
    <div className="p-4 space-y-4">
      <div>
        <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400">{project.project_code || project.tracker_id}</p>
        <h2 className="text-base font-bold text-gray-900 dark:text-slate-100">{project.project_title}</h2>
        <Link to="/projects" className="text-xs text-blue-600 dark:text-blue-400 hover:underline">Open in Project Tracker</Link>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Work progress" value={wp === null ? '—' : `${wp}%`} />
        <Stat label="Plan progress" value={pp === null ? '—' : `${pp}%`} />
        <Stat label="Overdue plan" value={project.plan_overdue} tone={project.plan_overdue ? 'text-red-600' : undefined} />
      </div>

      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">Members ({people.length})</h3>
        {people.length === 0 ? <p className="text-sm text-gray-500">No one mapped yet.</p> : (
          <ul className="space-y-1">
            {people.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => onMember(m.id)} aria-pressed={memberFilter === m.id}
                  className={`w-full text-left rounded-md px-2 py-1.5 ${memberFilter === m.id ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-medium text-gray-900 dark:text-slate-100 truncate">{m.name}</span>
                    {!m.mapped && <span className="text-[10px] px-1.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" title="Filed work here but is not mapped to the project">not mapped</span>}
                    <span className="ml-auto text-[11px] text-gray-500">{m.items} item{m.items === 1 ? '' : 's'}</span>
                  </div>
                  <Meter done={m.done} total={m.total} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">Project milestones</h3>
        {plan.length === 0 ? <p className="text-sm text-gray-500">None planned.</p> : (
          <ul className="space-y-1.5">
            {plan.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-sm">
                <span className={`h-2 w-2 rounded-full shrink-0 ${m.status === 'completed' ? 'bg-emerald-500' : m.is_overdue ? 'bg-red-500' : 'bg-gray-300 dark:bg-slate-600'}`} />
                <span className="flex-1 min-w-0 truncate text-gray-800 dark:text-slate-200">{m.title}</span>
                <span className="text-[11px] text-gray-500">{MILESTONE_STATUS_LABEL[m.status]} · {m.completion_pct}%</span>
                <span className={`text-[11px] w-14 text-right ${m.is_overdue ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{fmt(m.target_date)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">Recent updates</h3>
        {recent.length === 0 ? <p className="text-sm text-gray-500">No updates yet.</p> : (
          <ul className="space-y-2">
            {recent.map((r) => (
              <li key={r.id} className="text-sm">
                <div className="flex items-center gap-2 text-[11px] text-gray-500">
                  <span className="font-medium text-gray-700 dark:text-slate-200">{r.author_name}</span>
                  {r.source_type === 'work_milestone' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 rounded bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300 font-semibold">
                      {r.reopened_at ? <RotateCcw className="w-3 h-3" /> : <Flag className="w-3 h-3" />} Milestone
                    </span>
                  )}
                  <span className="ml-auto">{ago(r.created_at)}</span>
                </div>
                <p className={`text-gray-700 dark:text-slate-300 ${r.reopened_at ? 'line-through text-gray-400' : ''}`}>{r.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function MemberSummary({ member, works, projectName }: { member: PMember; works: PWork[]; projectName: Map<string, string> }) {
  const done = works.filter(isDone).length;
  const ms = works.reduce((s, w) => s + w.milestones, 0);
  const msDone = works.reduce((s, w) => s + w.milestones_done, 0);
  const byProject = new Map<string, { name: string; items: number; done: number; total: number }>();
  works.forEach((w) => {
    const key = w.project_id || 'none';
    const cur = byProject.get(key) || { name: w.project_id ? projectName.get(w.project_id) || w.project_name : 'Not linked to a project', items: 0, done: 0, total: 0 };
    cur.items += 1;
    cur.done += w.milestones_done;
    cur.total += w.milestones;
    byProject.set(key, cur);
  });
  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-base font-bold text-gray-900 dark:text-slate-100">{member.full_name}</h2>
        <p className="text-xs text-gray-500 dark:text-slate-400">{[member.designation, member.department].filter(Boolean).join(' · ') || '—'}</p>
        <Link to={`/admin/work-overview?user=${member.id}`} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">Open in Work Overview</Link>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Work entries" value={works.length} />
        <Stat label="Completed" value={done} tone={done ? 'text-emerald-600' : undefined} />
        <Stat label="Milestones done" value={ms ? `${msDone}/${ms}` : '—'} />
      </div>
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">Project contributions</h3>
        {byProject.size === 0 ? <p className="text-sm text-gray-500">No work entries yet.</p> : (
          <ul className="space-y-1.5">
            {[...byProject.entries()].map(([k, p]) => (
              <li key={k}>
                <div className="flex items-center gap-2 text-sm">
                  <span className={`flex-1 truncate ${k === 'none' ? 'text-gray-500 italic' : 'text-gray-800 dark:text-slate-200'}`}>{p.name}</span>
                  <span className="text-[11px] text-gray-500">{p.items} item{p.items === 1 ? '' : 's'}</span>
                </div>
                <Meter done={p.done} total={p.total} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
