import { useState, useEffect, useMemo } from 'react';
import { FolderKanban, Search, Plus, SlidersHorizontal, FileText, RefreshCw, ArrowDownUp } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Project, PROJECT_CATEGORIES, PROJECT_STATUSES } from '../types/project';
import { Button } from '../components/ui';
import ProjectFormModal from '../components/ProjectFormModal';
import ProjectDetailPanel, { Avatar, RagBadge, DaysBadge, fmtDate } from '../components/ProjectDetailPanel';
import DeleteConfirmationModal from '../components/DeleteConfirmationModal';

type ListTab = 'all' | 'active' | 'risk' | 'closing';
type SortKey = 'updated' | 'closing' | 'tracker' | 'title';

const isActive = (p: Project) => p.status === 'Active' || p.status === 'In Progress';
const isAtRisk = (p: Project) => p.rag_status === 'Red' || p.rag_status === 'Amber' || (p.days_to_close ?? 1) < 0;
const isClosingSoon = (p: Project) => p.days_to_close !== null && p.days_to_close !== undefined && p.days_to_close <= 30;
const lastActivity = (p: Project) =>
  Math.max(
    p.latest_achievement_date ? new Date(p.latest_achievement_date).getTime() : 0,
    p.last_weekly_update ? new Date(p.last_weekly_update).getTime() : 0,
    new Date(p.updated_at).getTime() || 0
  );

const selectCls =
  'px-3 py-2 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500';

export default function ProjectsPage() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('create_projects');

  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [listTab, setListTab] = useState<ListTab>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [ragFilter, setRagFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);

  // ?new=1 (dashboard quick action) opens the create form straight away.
  const [formOpen, setFormOpen] = useState(() => canCreate && new URLSearchParams(window.location.search).get('new') === '1');
  const [editing, setEditing] = useState<Project | null>(null);
  const [toDelete, setToDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetchProjects();
  }, [statusFilter, ragFilter, categoryFilter]);

  const fetchProjects = async () => {
    try {
      setLoading(true);
      setLoadError('');
      const params: Record<string, string> = {};
      if (statusFilter !== 'all') params.status = statusFilter;
      if (ragFilter !== 'all') params.rag_status = ragFilter;
      if (categoryFilter !== 'all') params.category = categoryFilter;
      const { data, error } = await api.get('/api/projects', params);
      if (error) throw error;
      setProjects(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  };

  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      [p.project_title, p.project_code, p.tracker_id, p.funding_agency, p.faculty_lead_pi, p.accountable_owner_poc]
        .some((v) => v && v.toLowerCase().includes(q))
    );
  }, [projects, search]);

  const counts = useMemo(
    () => ({
      all: searched.length,
      active: searched.filter(isActive).length,
      risk: searched.filter(isAtRisk).length,
      closing: searched.filter(isClosingSoon).length,
    }),
    [searched]
  );

  const visible = useMemo(() => {
    const byTab = { all: () => true, active: isActive, risk: isAtRisk, closing: isClosingSoon }[listTab];
    const list = searched.filter(byTab);
    const cmp: Record<SortKey, (a: Project, b: Project) => number> = {
      updated: (a, b) => lastActivity(b) - lastActivity(a),
      closing: (a, b) => (a.days_to_close ?? Infinity) - (b.days_to_close ?? Infinity),
      tracker: (a, b) => a.tracker_id.localeCompare(b.tracker_id, undefined, { numeric: true }),
      title: (a, b) => a.project_title.localeCompare(b.project_title),
    };
    return [...list].sort(cmp[sortKey]);
  }, [searched, listTab, sortKey]);

  // Keep a valid selection: stay on the chosen project while it is visible, else fall back to the first one.
  const selected = visible.find((p) => p.id === selectedId) || visible[0] || null;
  const selIdx = selected ? visible.indexOf(selected) : -1;

  const select = (p: Project) => {
    setSelectedId(p.id);
    setMobileDetail(true);
  };

  const handleSaved = (saved: Project) => {
    setProjects((prev) => {
      const i = prev.findIndex((p) => p.id === saved.id);
      if (i < 0) return [saved, ...prev];
      const copy = [...prev];
      copy[i] = { ...copy[i], ...saved };
      return copy;
    });
    setSelectedId(saved.id);
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      setDeleting(true);
      const { error } = await api.delete(`/api/projects/${toDelete.id}`);
      if (error) throw error;
      setProjects((prev) => prev.filter((p) => p.id !== toDelete.id));
      if (selectedId === toDelete.id) setSelectedId(visible[selIdx + 1]?.id || visible[selIdx - 1]?.id || null);
      setToDelete(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to delete project');
    } finally {
      setDeleting(false);
    }
  };

  const tabs: { id: ListTab; label: string; badge: string }[] = [
    { id: 'all', label: 'All Projects', badge: 'bg-blue-600 text-white' },
    { id: 'active', label: 'Active', badge: 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-300' },
    { id: 'risk', label: 'At Risk', badge: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' },
    { id: 'closing', label: 'Closing Soon', badge: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300' },
  ];

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100vh-70px-6rem)]">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">Project Tracker</h1>
          <p className="text-sm text-gray-500 dark:text-slate-400">
            Track and manage research grants, consultancies, deliverables and team governance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects, codes, funders, PI…"
              aria-label="Search projects"
              className="w-full pl-9 pr-3 py-2 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg text-sm text-gray-900 dark:text-slate-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            onClick={() => setShowFilters((s) => !s)}
            className={`p-2 rounded-lg border transition ${showFilters ? 'border-blue-300 bg-blue-50 text-blue-600 dark:bg-blue-950/40 dark:border-blue-800' : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800'}`}
            title="Filters"
            aria-label="Toggle filters"
            aria-expanded={showFilters}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          {canCreate && (
            <Button onClick={() => { setEditing(null); setFormOpen(true); }} leftIcon={<Plus className="w-4 h-4" />}>
              <span className="hidden sm:inline">Create Project</span>
            </Button>
          )}
        </div>
      </div>

      {showFilters && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectCls} aria-label="Status filter">
            <option value="all">All statuses</option>
            {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={ragFilter} onChange={(e) => setRagFilter(e.target.value)} className={selectCls} aria-label="RAG filter">
            <option value="all">All RAG</option>
            {['Green', 'Amber', 'Red', 'Grey'].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={selectCls} aria-label="Category filter">
            <option value="all">All categories</option>
            {PROJECT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {(statusFilter !== 'all' || ragFilter !== 'all' || categoryFilter !== 'all') && (
            <button onClick={() => { setStatusFilter('all'); setRagFilter('all'); setCategoryFilter('all'); }} className="text-xs text-blue-600 hover:underline">
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Master-detail */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(340px,430px)_1fr] gap-4">
        {/* List */}
        <aside className={`${mobileDetail ? 'hidden lg:flex' : 'flex'} flex-col min-h-0 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden`}>
          <div className="flex items-center border-b border-gray-200 dark:border-slate-800 px-2 overflow-x-auto" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={listTab === t.id}
                onClick={() => setListTab(t.id)}
                className={`flex items-center gap-1 px-2 py-3 text-[13px] font-medium whitespace-nowrap border-b-2 transition-colors ${listTab === t.id ? 'border-blue-600 text-blue-600 dark:text-blue-400' : 'border-transparent text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-slate-100'}`}
              >
                {t.label}
                <span className={`text-[11px] px-1.5 rounded-full font-semibold ${t.badge}`}>{counts[t.id]}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100 dark:border-slate-800 text-xs text-gray-500">
            <label className="flex items-center gap-1.5">
              <ArrowDownUp className="w-3.5 h-3.5" />
              Sort by
              <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} className="bg-transparent font-medium text-gray-800 dark:text-slate-200 focus:outline-none">
                <option value="updated">Latest update</option>
                <option value="closing">Closing date</option>
                <option value="tracker">Tracker ID</option>
                <option value="title">Title</option>
              </select>
            </label>
            <button onClick={fetchProjects} title="Refresh" aria-label="Refresh projects" className="p-1 hover:text-blue-600">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <ul className="flex-1 overflow-y-auto p-2 space-y-1.5" aria-label="Projects">
            {loading && projects.length === 0 ? (
              <li className="py-16 text-center text-sm text-gray-500">Loading projects…</li>
            ) : loadError ? (
              <li className="py-16 text-center text-sm text-rose-600">{loadError}</li>
            ) : visible.length === 0 ? (
              <li className="py-16 text-center">
                <FolderKanban className="w-10 h-10 text-gray-300 dark:text-slate-700 mx-auto mb-2" />
                <p className="text-sm text-gray-500">No projects match.</p>
              </li>
            ) : (
              visible.map((p) => {
                const isSel = selected?.id === p.id;
                const team = Array.isArray(p.team) ? p.team : [];
                return (
                  <li key={p.id}>
                    <button
                      onClick={() => select(p)}
                      aria-current={isSel}
                      className={`w-full text-left flex gap-3 p-3 rounded-xl border transition-colors ${isSel ? 'bg-blue-50/70 border-blue-200 border-l-4 border-l-blue-600 dark:bg-blue-950/30 dark:border-blue-900' : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/60'}`}
                    >
                      <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/40 flex items-center justify-center flex-shrink-0">
                        <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">{p.tracker_id}</span>
                          <RagBadge rag={p.rag_status} />
                        </div>
                        <div className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate mt-0.5">{p.project_title}</div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-xs text-gray-500 truncate">
                            {[p.project_code, p.funding_agency].filter(Boolean).join(' · ') || '—'}
                          </span>
                          <DaysBadge days={p.days_to_close} />
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {p.category && <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 truncate max-w-[110px]">{p.category}</span>}
                            <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 whitespace-nowrap">{p.status}</span>
                            {team.length > 0 && (
                              <div className="flex -space-x-1.5 ml-1" title={team.map((m) => m.name).join(', ')}>
                                {team.slice(0, 3).map((m, i) => <Avatar key={m.id || i} name={m.name} external={m.is_external} size="sm" />)}
                              </div>
                            )}
                          </div>
                          <span className="text-[11px] text-gray-400 whitespace-nowrap">
                            {p.last_weekly_update ? `Updated ${fmtDate(p.last_weekly_update)}` : 'No updates'}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>

        {/* Details */}
        <section className={`${mobileDetail ? 'block' : 'hidden lg:block'} min-h-0 min-w-0`}>
          {selected ? (
            <ProjectDetailPanel
              project={selected}
              onEdit={(p) => { setEditing(p); setFormOpen(true); }}
              onDelete={setToDelete}
              onProjectUpdated={handleSaved}
              onPrev={selIdx > 0 ? () => setSelectedId(visible[selIdx - 1].id) : undefined}
              onNext={selIdx >= 0 && selIdx < visible.length - 1 ? () => setSelectedId(visible[selIdx + 1].id) : undefined}
              onBack={() => setMobileDetail(false)}
            />
          ) : (
            <div className="h-full min-h-[300px] flex items-center justify-center bg-white dark:bg-slate-900 border border-dashed border-gray-300 dark:border-slate-700 rounded-2xl text-sm text-gray-500">
              {loading ? 'Loading…' : 'Select a project to see its details.'}
            </div>
          )}
        </section>
      </div>

      {formOpen && (
        <ProjectFormModal isOpen={formOpen} onClose={() => setFormOpen(false)} onSuccess={handleSaved} project={editing} />
      )}
      {toDelete && (
        <DeleteConfirmationModal
          isOpen
          onClose={() => setToDelete(null)}
          onConfirm={confirmDelete}
          title="Delete Project Tracker Entry"
          message={`Are you sure you want to delete "${toDelete.project_title}" (${toDelete.tracker_id})? All recorded updates will be permanently removed.`}
          loading={deleting}
        />
      )}
    </div>
  );
}
