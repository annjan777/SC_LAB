import { CalendarDays, Search } from 'lucide-react';
import { IssueType, WorkPriority } from '../types/work';
import { ISSUE_TYPE_CONFIG, IssueTypeBadge, WorkPriorityBadge } from './WorkIssueBadge';

/** Minimal work-item shape shared by the user list (/api/work) and admin overview rows. */
export interface WorkRowData {
  id: string;
  issue_key?: string;
  issue_type?: IssueType;
  work_title: string;
  project_name?: string;
  description?: string;
  user_name?: string;
  department?: string;
  priority?: WorkPriority;
  admin_status?: string;
  latest_status?: string;
  completion_percentage?: number;
  end_date?: string;
  open_problems_count?: number;
}

export interface WorkListFilters {
  search: string;
  issueType: string;
  priority: string;
  status: string;
  project: string;
}

export const DEFAULT_LIST_FILTERS: WorkListFilters = {
  search: '',
  issueType: 'all',
  priority: 'all',
  status: 'all',
  project: 'all',
};

export const workStatus = (w: WorkRowData) =>
  w.latest_status === 'completed' || w.admin_status === 'completed' || w.admin_status === 'approved'
    ? 'completed'
    : w.latest_status || 'not_started';

export const isOverdue = (w: WorkRowData) => {
  if (!w.end_date || workStatus(w) === 'completed') return false;
  return new Date(w.end_date.slice(0, 10)) < new Date(new Date().toDateString());
};

export function filterWorks<T extends WorkRowData>(works: T[], f: WorkListFilters): T[] {
  const q = f.search.trim().toLowerCase();
  return works.filter((w) => {
    if (q && ![w.issue_key, w.work_title, w.project_name, w.description].some((v) => (v || '').toLowerCase().includes(q))) return false;
    if (f.issueType !== 'all' && (w.issue_type || 'task') !== f.issueType) return false;
    if (f.priority !== 'all' && w.priority !== f.priority) return false;
    if (f.project !== 'all' && (w.project_name || '') !== f.project) return false;
    if (f.status === 'overdue') return isOverdue(w);
    if (f.status === 'in_progress') return !['completed', 'not_started'].includes(workStatus(w));
    if (f.status !== 'all' && workStatus(w) !== f.status) return false;
    return true;
  });
}

export function workStats(works: WorkRowData[]) {
  const completed = works.filter((w) => workStatus(w) === 'completed').length;
  const notStarted = works.filter((w) => workStatus(w) === 'not_started').length;
  return {
    total: works.length,
    completed,
    inProgress: works.length - completed - notStarted,
    overdue: works.filter(isOverdue).length,
  };
}

const STATUS_STYLE: Record<string, string> = {
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  delayed: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800',
  blocked: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800',
  not_started: 'bg-gray-50 text-gray-600 border-gray-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function WorkStatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border capitalize ${STATUS_STYLE[status] || 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function ProgressBar({ pct }: { pct: number }) {
  const color = pct >= 100 ? 'bg-emerald-500' : pct >= 50 ? 'bg-blue-500' : pct >= 25 ? 'bg-amber-500' : 'bg-red-400';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <span className="text-[11px] font-semibold text-gray-600 dark:text-slate-300 w-8 text-right">{pct}%</span>
    </div>
  );
}

export function StatTile({ label, value, tone, active, onClick }: { label: string; value: number; tone: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-lg border px-2 py-2 text-left transition ${active ? 'border-blue-500 ring-1 ring-blue-500 bg-blue-50/60 dark:bg-blue-950/30' : 'border-gray-200 dark:border-slate-800 hover:border-gray-300 dark:hover:border-slate-700'}`}
    >
      <p className={`text-lg font-bold leading-tight ${tone}`}>{value}</p>
      <p className="text-[11px] text-gray-500 dark:text-slate-400">{label}</p>
    </button>
  );
}

export function WorkRow({ work, selected, onSelect }: { work: WorkRowData; selected: boolean; onSelect: () => void }) {
  const overdue = isOverdue(work);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      className={`w-full text-left px-4 py-3 border-l-[3px] transition ${selected ? 'border-l-blue-600 bg-blue-50/70 dark:bg-blue-950/30' : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-slate-800/50'}`}
    >
      <div className="flex items-center gap-2 mb-1">
        <IssueTypeBadge type={work.issue_type} showLabel={false} className="!px-1" />
        <span className="font-mono text-[11px] text-gray-500 dark:text-slate-400">{work.issue_key}</span>
        <span className="ml-auto"><WorkStatusPill status={workStatus(work)} /></span>
      </div>
      <p className="text-sm font-semibold text-gray-900 dark:text-slate-100 line-clamp-2">{work.work_title}</p>
      <p className="text-xs text-gray-500 dark:text-slate-400 truncate mt-0.5">{work.project_name || 'No project'}</p>
      <div className="mt-2"><ProgressBar pct={Number(work.completion_percentage) || 0} /></div>
      <div className="flex items-center gap-2 mt-2 text-[11px]">
        <WorkPriorityBadge priority={work.priority} className="!text-[11px] !py-0" />
        {(work.open_problems_count || 0) > 0 && (
          <span className="text-red-600 dark:text-red-400 font-medium">{work.open_problems_count} open problem{work.open_problems_count === 1 ? '' : 's'}</span>
        )}
        {work.end_date && (
          <span className={`ml-auto inline-flex items-center gap-1 ${overdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-gray-500 dark:text-slate-400'}`}>
            <CalendarDays className="h-3 w-3" />
            {overdue ? 'Overdue · ' : ''}
            {new Date(work.end_date).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}
          </span>
        )}
      </div>
    </button>
  );
}

const selectCls =
  'min-w-0 flex-1 px-2 py-1.5 text-xs rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500';

export function WorkListFilterBar({
  filters,
  onChange,
  projects,
}: {
  filters: WorkListFilters;
  onChange: (f: WorkListFilters) => void;
  /** When given, a Project filter is shown (admin view). */
  projects?: string[];
}) {
  const set = (patch: Partial<WorkListFilters>) => onChange({ ...filters, ...patch });
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          value={filters.search}
          onChange={(e) => set({ search: e.target.value })}
          placeholder="Search key, title, project…"
          aria-label="Search work items"
          className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="flex gap-1.5 flex-wrap">
        {projects && (
          <select aria-label="Project" value={filters.project} onChange={(e) => set({ project: e.target.value })} className={selectCls}>
            <option value="all">All projects</option>
            {projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
        <select aria-label="Type" value={filters.issueType} onChange={(e) => set({ issueType: e.target.value })} className={selectCls}>
          <option value="all">All types</option>
          {Object.entries(ISSUE_TYPE_CONFIG).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
        </select>
        <select aria-label="Priority" value={filters.priority} onChange={(e) => set({ priority: e.target.value })} className={selectCls}>
          <option value="all">All priorities</option>
          <option value="code_red">Code-Red</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select aria-label="Status" value={filters.status} onChange={(e) => set({ status: e.target.value })} className={selectCls}>
          <option value="all">All statuses</option>
          <option value="not_started">Not started</option>
          <option value="in_progress">In progress</option>
          <option value="delayed">Delayed</option>
          <option value="overdue">Overdue</option>
          <option value="completed">Completed</option>
        </select>
      </div>
    </div>
  );
}
