import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Briefcase, RefreshCw, Search } from 'lucide-react';
import { api } from '../lib/api';
import { Project, ProjectAccess, ProjectProgressCounts } from '../types/project';
import ProjectDetailPanel, { MyWorkItem, RagBadge } from '../components/ProjectDetailPanel';

type MyProject = Project & {
  access: ProjectAccess;
  progress: ProjectProgressCounts;
  my_work: MyWorkItem[];
};

/**
 * Projects the member is mapped to in the Project Tracker (project access), using the same detail panel
 * as the tracker but limited to what their ticks allow.
 */
export default function MyProjectsPage() {
  const [searchParams] = useSearchParams();
  const [projects, setProjects] = useState<MyProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('project'));
  const [mobileDetail, setMobileDetail] = useState(Boolean(searchParams.get('project')));

  const load = async () => {
    setLoading(true);
    const { data, error: err } = await api.get<any[]>('/api/projects/mine');
    if (err) setError(err.message || 'Could not load your projects');
    else {
      setError('');
      setProjects((Array.isArray(data) ? data : []).map((p) => ({ ...p, ...p.progress })));
    }
    setLoading(false);
  };
  useEffect(() => {
    load();
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? projects.filter((p) => `${p.project_title} ${p.project_code || ''} ${p.tracker_id}`.toLowerCase().includes(q)) : projects;
  }, [projects, search]);

  useEffect(() => {
    if (!loading && (!selectedId || !visible.some((p) => p.id === selectedId))) setSelectedId(visible[0]?.id ?? null);
  }, [visible, loading]);

  const selected = projects.find((p) => p.id === selectedId) || null;
  const idx = visible.findIndex((p) => p.id === selectedId);

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100vh-70px-6rem)]">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">My Projects</h1>
        <p className="text-sm text-gray-500 dark:text-slate-400">Projects you are mapped to in the Project Tracker. Report progress through your work items.</p>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(300px,380px)_1fr] gap-4">
        <aside className={`${mobileDetail ? 'hidden lg:flex' : 'flex'} flex-col min-h-0 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden`}>
          <div className="p-3 border-b border-gray-200 dark:border-slate-800 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search my projects…" aria-label="Search my projects"
                className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <button type="button" onClick={load} aria-label="Refresh" title="Refresh" className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <ul className="flex-1 overflow-y-auto p-2 space-y-1.5" aria-label="My projects">
            {loading && projects.length === 0 ? (
              <li className="p-6 text-center text-sm text-gray-500">Loading…</li>
            ) : visible.length === 0 ? (
              <li className="p-8 text-center text-sm text-gray-500 dark:text-slate-400">
                <Briefcase className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                {projects.length === 0 ? 'You are not mapped to any project yet. An admin adds you from the Project Tracker.' : 'No projects match your search.'}
              </li>
            ) : (
              visible.map((p) => {
                const total = p.progress.work_milestones || 0;
                const pct = total ? Math.round(((p.progress.work_milestones_done || 0) / total) * 100) : null;
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => { setSelectedId(p.id); setMobileDetail(true); }} aria-current={p.id === selectedId}
                      className={`w-full text-left rounded-xl border px-3 py-2.5 transition ${p.id === selectedId ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30' : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">{p.project_code || p.tracker_id}</span>
                        <span className="ml-auto"><RagBadge rag={p.rag_status} /></span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-slate-100 line-clamp-2">{p.project_title}</p>
                      <p className="text-[11px] text-gray-500 dark:text-slate-400">{p.status} · {p.my_work.length} of my work item{p.my_work.length === 1 ? '' : 's'}</p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct ?? 0}%` }} /></div>
                        <span className="text-[11px] text-gray-600 dark:text-slate-300 w-10 text-right">{pct === null ? '—' : `${pct}%`}</span>
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>

        <section className={`${mobileDetail ? 'block' : 'hidden lg:block'} min-h-0 min-w-0`}>
          {selected ? (
            <ProjectDetailPanel
              key={selected.id}
              project={selected}
              access={selected.access}
              myWork={selected.my_work}
              onEdit={() => {}}
              onDelete={() => {}}
              onProjectUpdated={() => load()}
              onPrev={idx > 0 ? () => setSelectedId(visible[idx - 1].id) : undefined}
              onNext={idx >= 0 && idx < visible.length - 1 ? () => setSelectedId(visible[idx + 1].id) : undefined}
              onBack={() => setMobileDetail(false)}
            />
          ) : (
            <div className="h-full min-h-[300px] flex items-center justify-center bg-white dark:bg-slate-900 border border-dashed border-gray-300 dark:border-slate-700 rounded-2xl text-sm text-gray-500">
              {loading ? 'Loading…' : 'Select a project to see its details.'}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
