import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Clock, Plus, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { AssignedWork } from '../types/work';
import { CodeRedAlertBanner } from '../components/WorkIssueBadge';
import WorkEntryFormModal from '../components/WorkEntryFormModal';
import WorkDetailPane from '../components/WorkDetailPane';
import {
  DEFAULT_LIST_FILTERS,
  StatTile,
  WorkListFilterBar,
  WorkListFilters,
  WorkRow,
  filterWorks,
  workStats,
} from '../components/WorkListPanel';
import { Button } from '../components/ui';

export default function WorkOverviewPage() {
  const { user, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Admins and super admins use the team view.
  useEffect(() => {
    if (profile?.user_role === 'admin' || profile?.user_role === 'super_admin') {
      navigate('/admin/work-overview', { replace: true });
    }
  }, [profile, navigate]);

  const [works, setWorks] = useState<AssignedWork[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(() => searchParams.get('new') === '1');
  const [filters, setFilters] = useState<WorkListFilters>(DEFAULT_LIST_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('workId'));
  const [mobileDetail, setMobileDetail] = useState(Boolean(searchParams.get('workId')));

  const canCreateWork = hasPermission('create_work');

  // The server only returns items this member owns or assigned.
  const fetchData = async () => {
    const { data } = await api.get<AssignedWork[]>('/api/work');
    setWorks(Array.isArray(data) ? data : []);
    setLoading(false);
  };

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  const visible = useMemo(() => filterWorks(works, filters), [works, filters]);
  const stats = useMemo(() => workStats(works), [works]);
  const codeRed = useMemo(() => works.filter((w) => w.priority === 'code_red'), [works]);
  const pendingRequests = works.reduce((n, w) => n + (w.pending_milestone_requests_count || 0), 0);

  // Keep a valid selection: the requested/previous item if it is still listed, else the first one.
  useEffect(() => {
    if (loading) return;
    if (!selectedId || !visible.some((w) => w.id === selectedId)) {
      setSelectedId(visible[0]?.id ?? null);
    }
  }, [visible, loading]);

  const select = (id: string) => {
    setSelectedId(id);
    setMobileDetail(true);
    if (searchParams.has('workId')) {
      searchParams.delete('workId');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const selected = works.find((w) => w.id === selectedId) || null;
  const statFilter = (status: string) => setFilters((f) => ({ ...f, status: f.status === status ? 'all' : status }));

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100vh-70px-6rem)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">Lab Work &amp; Issue Tracker</h1>
          <p className="text-sm text-gray-500 dark:text-slate-400">Your work items, milestones and progress in one place.</p>
        </div>
        {canCreateWork && (
          <Button id="create-work-entry-btn" variant="primary" onClick={() => setShowCreate(true)} leftIcon={<Plus className="h-4 w-4" />}>
            Create New Work Entry
          </Button>
        )}
      </div>

      {codeRed.length > 0 && <CodeRedAlertBanner activeWorks={codeRed} onViewWork={select} />}
      {pendingRequests > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-lg px-4 py-2.5 flex items-center gap-2 text-sm text-amber-900 dark:text-amber-200">
          <Clock className="w-4 h-4 shrink-0" />
          {pendingRequests} milestone change request{pendingRequests > 1 ? 's' : ''} pending admin approval. Current milestones stay active until approved.
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(320px,400px)_1fr] gap-4">
        {/* My Work Items */}
        <aside className={`${mobileDetail ? 'hidden lg:flex' : 'flex'} flex-col min-h-0 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden`}>
          <div className="p-3 space-y-3 border-b border-gray-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-gray-900 dark:text-slate-100">My Work Items</h2>
              <button type="button" onClick={fetchData} aria-label="Refresh" title="Refresh" className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800">
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <StatTile label="Total" value={stats.total} tone="text-gray-900 dark:text-slate-100" active={filters.status === 'all'} onClick={() => setFilters((f) => ({ ...f, status: 'all' }))} />
              <StatTile label="Completed" value={stats.completed} tone="text-emerald-600 dark:text-emerald-400" active={filters.status === 'completed'} onClick={() => statFilter('completed')} />
              <StatTile label="In progress" value={stats.inProgress} tone="text-blue-600 dark:text-blue-400" active={filters.status === 'in_progress'} onClick={() => statFilter('in_progress')} />
              <StatTile label="Overdue" value={stats.overdue} tone="text-red-600 dark:text-red-400" active={filters.status === 'overdue'} onClick={() => statFilter('overdue')} />
            </div>
            <WorkListFilterBar filters={filters} onChange={setFilters} />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800">
            {loading ? (
              <p className="p-6 text-center text-sm text-gray-500">Loading your work items…</p>
            ) : visible.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-500 dark:text-slate-400">
                {works.length === 0 ? 'No work entries yet. Create your first entry to start tracking.' : 'No work items match these filters.'}
              </p>
            ) : (
              visible.map((w) => <WorkRow key={w.id} work={w} selected={w.id === selectedId} onSelect={() => select(w.id)} />)
            )}
          </div>
          <p className="px-3 py-1.5 text-[11px] text-gray-500 dark:text-slate-400 border-t border-gray-200 dark:border-slate-800">
            Showing {visible.length} of {works.length}
          </p>
        </aside>

        {/* Details workspace */}
        <section className={`${mobileDetail ? 'block' : 'hidden lg:block'} min-h-0 min-w-0`}>
          <WorkDetailPane
            work={selected}
            onChanged={fetchData}
            onDeleted={() => {
              setSelectedId(null);
              setMobileDetail(false);
              fetchData();
            }}
            onBack={() => setMobileDetail(false)}
            emptyText={loading ? 'Loading…' : 'Select a work item to see its details.'}
          />
        </section>
      </div>

      <WorkEntryFormModal isOpen={showCreate && canCreateWork} initialProjectId={searchParams.get('project')} onClose={() => setShowCreate(false)} onSuccess={fetchData} />
    </div>
  );
}
