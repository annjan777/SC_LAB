import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, GitPullRequest, Plus, RefreshCw, Search, ShieldCheck, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import AdminWorkDetailModal from '../../components/AdminWorkDetailModal';
import WorkEntryFormModal from '../../components/WorkEntryFormModal';
import MilestoneChangeRequestReviewModal from '../../components/MilestoneChangeRequestReviewModal';
import WorkDetailPane from '../../components/WorkDetailPane';
import { CodeRedAlertBanner } from '../../components/WorkIssueBadge';
import {
  DEFAULT_LIST_FILTERS,
  ProgressBar,
  StatTile,
  WorkListFilterBar,
  WorkListFilters,
  WorkRow,
  WorkRowData,
  filterWorks,
  workStats,
} from '../../components/WorkListPanel';
import { MilestoneChangeRequest } from '../../types/work';
import { Button } from '../../components/ui';

type TeamWork = WorkRowData & {
  user_id: string;
  work_id: string;
  pending_milestone_requests_count?: number;
};

interface Member {
  id: string;
  name: string;
  department: string;
}

interface Statistics {
  totalUsers: number;
  usersWithWork: number;
  delayedWorkCount: number;
  highImpactProblemsCount: number;
  openSupportRequests: Record<string, number>;
}

const ALL = '__all__';

export default function AdminWorkOverviewPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    // Only admin and super_admin users should access Team Work Overview
    if (profile !== null && profile?.user_role !== 'admin' && profile?.user_role !== 'super_admin') {
      navigate('/work-overview', { replace: true });
    }
  }, [profile, navigate]);

  const [works, setWorks] = useState<TeamWork[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [stats, setStats] = useState<Statistics | null>(null);
  const [pendingRequests, setPendingRequests] = useState<MilestoneChangeRequest[]>([]);
  const [codeRed, setCodeRed] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [memberSearch, setMemberSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<string>(searchParams.get('user') || ALL);
  const [filters, setFilters] = useState<WorkListFilters>(DEFAULT_LIST_FILTERS);
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(searchParams.get('workId'));
  // Below xl only one panel fits; this tracks which one is showing.
  const [step, setStep] = useState<'users' | 'works' | 'detail'>(searchParams.get('workId') ? 'detail' : searchParams.get('user') ? 'works' : 'users');

  const [showCreate, setShowCreate] = useState(false);
  const [reviewWorkId, setReviewWorkId] = useState<string | null>(null);
  const [changeRequest, setChangeRequest] = useState<MilestoneChangeRequest | null>(null);

  const fetchData = async () => {
    const { data: overview } = await api.get<any>('/api/admin/work/overview');
    if (overview) {
      const rows: TeamWork[] = (overview.workData || []).map((w: any) => ({ ...w, id: w.work_id || w.id }));
      setWorks(rows);
      const byId = new Map<string, Member>();
      rows.forEach((w) => {
        if (w.user_id && !byId.has(w.user_id)) byId.set(w.user_id, { id: w.user_id, name: w.user_name || 'Team member', department: w.department || '' });
      });
      (overview.usersWithoutWork || []).forEach((u: any) => {
        if (!byId.has(u.id)) byId.set(u.id, { id: u.id, name: u.full_name || 'Team member', department: u.department || '' });
      });
      setMembers([...byId.values()].sort((a, b) => a.name.localeCompare(b.name)));
      setStats(overview.statistics || null);
      setPendingRequests(overview.pendingMilestoneRequests || []);
      setCodeRed(overview.activeCodeRedWorks || []);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchData();
  }, []);

  // A deep-linked work item opens with its owner selected.
  useEffect(() => {
    const target = searchParams.get('workId');
    const w = target && works.find((x) => x.id === target);
    if (w) setSelectedUser(w.user_id);
  }, [works]);

  const memberStats = useMemo(() => {
    const m = new Map<string, { count: number; avg: number; delayed: boolean }>();
    members.forEach((u) => {
      const own = works.filter((w) => w.user_id === u.id);
      m.set(u.id, {
        count: own.length,
        avg: own.length ? Math.round(own.reduce((s, w) => s + (Number(w.completion_percentage) || 0), 0) / own.length) : 0,
        delayed: own.some((w) => w.latest_status === 'delayed'),
      });
    });
    return m;
  }, [members, works]);

  const visibleMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return q ? members.filter((u) => `${u.name} ${u.department}`.toLowerCase().includes(q)) : members;
  }, [members, memberSearch]);

  const userWorks = useMemo(() => (selectedUser === ALL ? works : works.filter((w) => w.user_id === selectedUser)), [works, selectedUser]);
  const visibleWorks = useMemo(() => filterWorks(userWorks, filters), [userWorks, filters]);
  const userStats = useMemo(() => workStats(userWorks), [userWorks]);
  const projects = useMemo(() => [...new Set(userWorks.map((w) => w.project_name || '').filter(Boolean))].sort(), [userWorks]);

  useEffect(() => {
    if (loading) return;
    if (!selectedWorkId || !visibleWorks.some((w) => w.id === selectedWorkId)) {
      setSelectedWorkId(visibleWorks[0]?.id ?? null);
    }
  }, [visibleWorks, loading]);

  const chooseUser = (id: string) => {
    setSelectedUser(id);
    setFilters((f) => ({ ...f, project: 'all' }));
    setStep('works');
  };

  const chooseWork = (id: string) => {
    setSelectedWorkId(id);
    setStep('detail');
    if (searchParams.has('workId')) {
      searchParams.delete('workId');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const selectedWork = works.find((w) => w.id === selectedWorkId) || null;
  const selectedMember = members.find((u) => u.id === selectedUser);
  const supportTotal = Object.values(stats?.openSupportRequests || {}).reduce((a, b) => a + Number(b || 0), 0);
  const statFilter = (status: string) => setFilters((f) => ({ ...f, status: f.status === status ? 'all' : status }));
  const panel = 'flex-col min-h-0 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden';

  return (
    <div className="flex flex-col gap-4 xl:h-[calc(100vh-70px-6rem)]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">Team Work Overview</h1>
          {stats && (
            <p className="text-sm text-gray-500 dark:text-slate-400">
              {stats.usersWithWork}/{stats.totalUsers} members with work · {stats.delayedWorkCount} delayed · {stats.highImpactProblemsCount} high-impact problems ·{' '}
              <span title={Object.entries(stats.openSupportRequests || {}).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', ')}>
                {supportTotal} open support requests
              </span>
            </p>
          )}
        </div>
        <Button id="create-work-entry-btn" variant="primary" onClick={() => setShowCreate(true)} leftIcon={<Plus className="h-4 w-4" />}>
          Create New Work Entry
        </Button>
      </div>

      {codeRed.length > 0 && (
        <CodeRedAlertBanner
          activeWorks={codeRed}
          onViewWork={(id) => {
            const w = works.find((x) => x.id === id);
            if (w) setSelectedUser(w.user_id);
            chooseWork(id);
          }}
        />
      )}

      {pendingRequests.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-2 text-sm text-amber-900 dark:text-amber-200">
          <GitPullRequest className="h-4 w-4 shrink-0" />
          <span className="font-semibold">{pendingRequests.length} milestone edit request{pendingRequests.length > 1 ? 's' : ''} awaiting review:</span>
          {pendingRequests.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setChangeRequest(r)}
              title={`${r.work_title} — by ${r.requester_name}`}
              className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold"
            >
              Review {r.issue_key}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[260px_minmax(300px,380px)_1fr] gap-4">
        {/* Panel 1: members */}
        <aside className={`${step === 'users' ? 'flex' : 'hidden xl:flex'} ${panel} max-h-[75vh] xl:max-h-none`}>
          <div className="p-3 space-y-2 border-b border-gray-200 dark:border-slate-800">
            <h2 className="text-sm font-bold text-gray-900 dark:text-slate-100 flex items-center gap-1.5"><Users className="h-4 w-4" /> Team members</h2>
            <div className="relative">
              <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search members…"
                aria-label="Search members"
                className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800">
            <MemberRow name="All members" count={works.length}
              avg={works.length ? Math.round(works.reduce((s, w) => s + (Number(w.completion_percentage) || 0), 0) / works.length) : 0}
              selected={selectedUser === ALL} onClick={() => chooseUser(ALL)} />
            {loading && <p className="p-4 text-sm text-gray-500">Loading…</p>}
            {visibleMembers.map((u) => {
              const s = memberStats.get(u.id)!;
              return <MemberRow key={u.id} name={u.name} sub={u.department} count={s.count} avg={s.avg} delayed={s.delayed} selected={selectedUser === u.id} onClick={() => chooseUser(u.id)} />;
            })}
          </div>
        </aside>

        {/* Panel 2: the selected member's work items */}
        <aside className={`${step === 'works' ? 'flex' : 'hidden xl:flex'} ${panel} max-h-[75vh] xl:max-h-none`}>
          <div className="p-3 space-y-3 border-b border-gray-200 dark:border-slate-800">
            <button type="button" onClick={() => setStep('users')} className="xl:hidden inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400">
              <ArrowLeft className="h-4 w-4" /> Members
            </button>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-gray-900 dark:text-slate-100 truncate">{selectedMember ? selectedMember.name : 'All members'}</h2>
                <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">{selectedMember?.department || 'Work items'}</p>
              </div>
              <button type="button" onClick={fetchData} aria-label="Refresh" title="Refresh" className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800">
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <StatTile label="Total" value={userStats.total} tone="text-gray-900 dark:text-slate-100" active={filters.status === 'all'} onClick={() => setFilters((f) => ({ ...f, status: 'all' }))} />
              <StatTile label="Done" value={userStats.completed} tone="text-emerald-600 dark:text-emerald-400" active={filters.status === 'completed'} onClick={() => statFilter('completed')} />
              <StatTile label="Active" value={userStats.inProgress} tone="text-blue-600 dark:text-blue-400" active={filters.status === 'in_progress'} onClick={() => statFilter('in_progress')} />
              <StatTile label="Overdue" value={userStats.overdue} tone="text-red-600 dark:text-red-400" active={filters.status === 'overdue'} onClick={() => statFilter('overdue')} />
            </div>
            <WorkListFilterBar filters={filters} onChange={setFilters} projects={projects} />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800">
            {visibleWorks.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-500 dark:text-slate-400">
                {userWorks.length === 0 ? 'No work items for this member.' : 'No work items match these filters.'}
              </p>
            ) : (
              visibleWorks.map((w) => (
                <div key={w.id}>
                  {selectedUser === ALL && <p className="px-4 pt-2 -mb-1 text-[11px] font-medium text-gray-500 dark:text-slate-400">{w.user_name}</p>}
                  <WorkRow work={w} selected={w.id === selectedWorkId} onSelect={() => chooseWork(w.id)} />
                </div>
              ))
            )}
          </div>
          <p className="px-3 py-1.5 text-[11px] text-gray-500 dark:text-slate-400 border-t border-gray-200 dark:border-slate-800">
            Showing {visibleWorks.length} of {userWorks.length}
          </p>
        </aside>

        {/* Panel 3: shared details workspace */}
        <section className={`${step === 'detail' ? 'block' : 'hidden xl:block'} min-h-0 min-w-0`}>
          <WorkDetailPane
            work={selectedWork}
            onChanged={fetchData}
            onDeleted={() => {
              setSelectedWorkId(null);
              setStep('works');
              fetchData();
            }}
            onBack={() => setStep('works')}
            headerActions={
              selectedWork && (
                <button
                  type="button"
                  onClick={() => setReviewWorkId(selectedWork.id)}
                  className="p-2 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition"
                  title="Admin review (status & feedback)"
                  aria-label="Admin review"
                >
                  <ShieldCheck className="h-4 w-4" />
                </button>
              )
            }
            emptyText={loading ? 'Loading…' : 'Select a work item to see its details.'}
          />
        </section>
      </div>

      {reviewWorkId && (
        <AdminWorkDetailModal
          workId={reviewWorkId}
          onClose={() => {
            setReviewWorkId(null);
            fetchData();
          }}
        />
      )}

      <WorkEntryFormModal
        isOpen={showCreate}
        onClose={() => setShowCreate(false)}
        onSuccess={() => {
          setShowCreate(false);
          fetchData();
        }}
      />

      <MilestoneChangeRequestReviewModal
        isOpen={Boolean(changeRequest)}
        onClose={() => setChangeRequest(null)}
        request={changeRequest}
        onReviewed={() => {
          setChangeRequest(null);
          fetchData();
        }}
      />
    </div>
  );
}

function MemberRow({ name, sub, count, avg, delayed, selected, onClick }: {
  name: string; sub?: string; count: number; avg: number; delayed?: boolean; selected: boolean; onClick: () => void;
}) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected}
      className={`w-full text-left px-3 py-2.5 border-l-[3px] transition ${selected ? 'border-l-blue-600 bg-blue-50/70 dark:bg-blue-950/30' : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}
    >
      <div className="flex items-center gap-2.5">
        <span className="h-8 w-8 shrink-0 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center justify-center">{initials}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate flex items-center gap-1.5">
            {name}
            {delayed && <span className="h-1.5 w-1.5 rounded-full bg-red-500" title="Has delayed work" />}
          </p>
          <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">{[sub, `${count} item${count === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {count > 0 && <div className="mt-1.5 pl-[42px]"><ProgressBar pct={avg} /></div>}
    </button>
  );
}
