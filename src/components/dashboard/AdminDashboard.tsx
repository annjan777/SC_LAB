import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertTriangle, ListTodo, Boxes, ClipboardCheck, FolderKanban, FolderPlus, Hourglass, PackagePlus, Plane, ShieldCheck,
  ShoppingCart, UserCog, Users, Warehouse, Zap,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import TodayTodo from './TodayTodo';
import { ActivityFeed, ActivityItem, Bar, Empty, Panel, ProjectList, ProjectSummary, QuickLink } from './shared';

type ApprovalKey = 'purchases' | 'leaves' | 'inventory' | 'milestones';
interface ApprovalRow {
  id: string; subject: string; requester: string | null; submitted_at: string; status: string; link: string;
  from_date?: string; to_date?: string; quantity?: number; total_cost?: number | null; currency?: string | null;
}

export interface AdminOverview {
  scope: 'admin';
  today: string;
  stats: {
    members: { active: number; new_this_month: number };
    work: { active: number; new_this_week: number } | null;
    approvals: { total: number; by_type: Partial<Record<ApprovalKey, number>> };
    alerts: { total: number; low_stock: number | null; overdue_returns: number | null; delayed_work: number | null };
  };
  approvals: Partial<Record<ApprovalKey, { count: number; items: ApprovalRow[] }>>;
  projects: ProjectSummary[] | null;
  resources: {
    low_stock: { count: number; items: Array<{ id: string; item_name: string; quantity: number }> } | null;
    returns: { overdue: number; due_soon: number; items: Array<{ id: string; item_name: string; borrower: string | null; due: string }> } | null;
    maintenance: { count: number; items: Array<{ id: string; name: string; due: string }> } | null;
    bookings_this_week: number | null;
  };
  workload: Array<{ id: string; name: string; department: string | null; total: number; overdue: number; progress: number }> | null;
  workload_total: number;
  activity: ActivityItem[];
}

const APPROVAL_TABS: Array<{ key: ApprovalKey; label: string; module: string }> = [
  { key: 'purchases', label: 'Purchase', module: '/admin/procurement' },
  { key: 'leaves', label: 'Leave', module: '/admin/leaves' },
  { key: 'inventory', label: 'Inventory', module: '/inventory' },
  { key: 'milestones', label: 'Milestone changes', module: '/admin/work-overview' },
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function AdminDashboard({ data }: { data: AdminOverview }) {
  const { hasPermission } = useAuth();
  const tabs = APPROVAL_TABS.filter((t) => data.approvals[t.key]);
  // Open the first category that has something waiting.
  const [tab, setTab] = useState<ApprovalKey | undefined>(() => (tabs.find((t) => data.approvals[t.key]!.count > 0) || tabs[0])?.key);
  const s = data.stats;
  const current = tab ? data.approvals[tab] : undefined;
  const currentTab = tabs.find((t) => t.key === tab);

  const approvalBreakdown = tabs
    .filter((t) => (s.approvals.by_type[t.key] || 0) > 0)
    .map((t) => `${s.approvals.by_type[t.key]} ${t.label.toLowerCase()}`)
    .join(' · ');
  const alertBreakdown = [
    s.alerts.low_stock ? plural(s.alerts.low_stock, 'low-stock item') : '',
    s.alerts.overdue_returns ? plural(s.alerts.overdue_returns, 'overdue return') : '',
    s.alerts.delayed_work ? `${s.alerts.delayed_work} delayed / overdue work` : '',
  ].filter(Boolean).join(' · ');

  const r = data.resources;
  const resourceRows = [
    r.low_stock && {
      icon: <Boxes className="h-4 w-4" />, label: 'Low-stock items', value: r.low_stock.count, tone: r.low_stock.count ? 'text-red-600 dark:text-red-400' : '',
      detail: r.low_stock.items.map((i) => `${i.item_name} (${i.quantity})`).join(', '), to: '/inventory',
    },
    r.returns && {
      icon: <AlertTriangle className="h-4 w-4" />, label: 'Equipment returns overdue', value: r.returns.overdue, tone: r.returns.overdue ? 'text-red-600 dark:text-red-400' : '',
      detail: r.returns.due_soon ? `${r.returns.due_soon} more due within 7 days` : r.returns.items.map((i) => `${i.item_name} · ${i.borrower || ''}`).join(', '), to: '/inventory',
    },
    r.bookings_this_week !== null && {
      icon: <Warehouse className="h-4 w-4" />, label: 'Facility bookings (next 7 days)', value: r.bookings_this_week, tone: '', detail: '', to: '/facilities',
    },
    r.maintenance && {
      icon: <Hourglass className="h-4 w-4" />, label: 'Maintenance due in 30 days', value: r.maintenance.count, tone: r.maintenance.count ? 'text-amber-600 dark:text-amber-400' : '',
      detail: r.maintenance.items.map((m) => `${m.name} · ${shortDate(m.due)}`).join(', '), to: '/facilities',
    },
  ].filter(Boolean) as Array<{ icon: JSX.Element; label: string; value: number; tone: string; detail: string; to: string }>;

  return (
    <div className="space-y-5">
      {/* Lab overview */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Tile icon={<Users className="h-5 w-5" />} label="Active lab members" value={s.members.active}
          note={s.members.new_this_month ? `+${s.members.new_this_month} this month` : 'No new members this month'}
          to={hasPermission('manage_users') ? '/admin/users' : undefined} />
        {s.work && (
          <Tile icon={<ClipboardCheck className="h-5 w-5" />} label="Active work items" value={s.work.active}
            note={s.work.new_this_week ? `+${s.work.new_this_week} created this week` : 'None created this week'} to="/admin/work-overview" />
        )}
        {tabs.length > 0 && (
          <Tile icon={<ShieldCheck className="h-5 w-5" />} label="Pending approvals" value={s.approvals.total}
            note={approvalBreakdown || 'Nothing waiting'} tone={s.approvals.total ? 'text-amber-600 dark:text-amber-400' : undefined} />
        )}
        {[s.alerts.low_stock, s.alerts.overdue_returns, s.alerts.delayed_work].some((v) => v !== null) && (
          <Tile icon={<AlertTriangle className="h-5 w-5" />} label="Alerts requiring action" value={s.alerts.total}
            note={alertBreakdown || 'No open alerts'} tone={s.alerts.total ? 'text-red-600 dark:text-red-400' : undefined} />
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Admin's own to-do for today */}
        <Panel title="Today's to-do" subtitle={new Date(`${data.today}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} icon={<ListTodo className="h-5 w-5" />}>
          <TodayTodo />
        </Panel>

        {/* Pending approvals */}
        {tabs.length > 0 && (
          <Panel title="Pending approvals" subtitle="Requests waiting for a decision" icon={<ShieldCheck className="h-5 w-5" />}
            action={currentTab ? { label: 'Open module', to: currentTab.module } : undefined}>
            <div role="tablist" className="flex gap-1 border-b border-gray-200 dark:border-slate-800 mb-2 overflow-x-auto">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                  className={`px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 -mb-px ${tab === t.key ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200'}`}>
                  {t.label} ({data.approvals[t.key]!.count})
                </button>
              ))}
            </div>
            {!current || current.items.length === 0 ? (
              <Empty>No pending {currentTab?.label.toLowerCase()} requests.</Empty>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-slate-800">
                {current.items.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-slate-100 truncate">{a.subject}</p>
                      <p className="text-[11px] text-gray-500 dark:text-slate-400 truncate">
                        {[a.requester, a.from_date ? `${shortDate(a.from_date)} – ${shortDate(a.to_date!)}` : null,
                          a.quantity ? `qty ${a.quantity}` : null,
                          a.total_cost ? `${a.currency || 'INR'} ${Number(a.total_cost).toLocaleString()}` : null,
                          `submitted ${shortDate(a.submitted_at)}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 capitalize">{a.status}</span>
                    <Link to={a.link} className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">Review</Link>
                  </li>
                ))}
                {current.count > current.items.length && (
                  <li className="pt-2 text-xs text-gray-500 dark:text-slate-400">+{current.count - current.items.length} more in the module</li>
                )}
              </ul>
            )}
          </Panel>
        )}

        {/* Project health */}
        {data.projects && (
          <Panel title="Lab-wide project health" subtitle="Open projects, most urgent first" icon={<FolderKanban className="h-5 w-5" />}
            action={{ label: 'View all', to: '/projects' }}>
            {data.projects.length === 0 ? <Empty>No open projects.</Empty> : <ProjectList projects={data.projects} limit={6} />}
          </Panel>
        )}

        {/* Inventory & facilities */}
        {resourceRows.length > 0 && (
          <Panel title="Inventory & facilities" subtitle="Stock, returns, bookings and maintenance" icon={<Boxes className="h-5 w-5" />}>
            <ul className="divide-y divide-gray-100 dark:divide-slate-800">
              {resourceRows.map((row) => (
                <li key={row.label}>
                  <Link to={row.to} className="flex items-center gap-3 py-2.5 group">
                    <span className="text-gray-400 dark:text-slate-500">{row.icon}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-gray-800 dark:text-slate-200 group-hover:text-blue-600 dark:group-hover:text-blue-400">{row.label}</span>
                      {row.detail && <span className="block text-[11px] text-gray-500 dark:text-slate-400 truncate">{row.detail}</span>}
                    </span>
                    <span className={`text-lg font-bold ${row.tone || 'text-gray-900 dark:text-slate-100'}`}>{row.value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {/* Team workload */}
        {data.workload && (
          <Panel title="Team workload" subtitle="Members with work items, most overdue first" icon={<Users className="h-5 w-5" />}
            action={{ label: data.workload_total > data.workload.length ? `All ${data.workload_total}` : 'Work overview', to: '/admin/work-overview' }}>
            {data.workload.length === 0 ? (
              <Empty>No work items assigned yet.</Empty>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">
                    <th className="text-left font-medium pb-2">Member</th>
                    <th className="text-right font-medium pb-2 w-14">Items</th>
                    <th className="text-right font-medium pb-2 w-16">Overdue</th>
                    <th className="text-left font-medium pb-2 pl-4 w-[34%]">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {data.workload.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-2">
                        <Link to={`/admin/work-overview?user=${m.id}`} className="font-medium text-gray-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400">{m.name}</Link>
                        {m.department && <span className="block text-[11px] text-gray-500 dark:text-slate-400">{m.department}</span>}
                      </td>
                      <td className="py-2 text-right text-gray-700 dark:text-slate-300">{m.total}</td>
                      <td className={`py-2 text-right ${m.overdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-gray-400'}`}>{m.overdue}</td>
                      <td className="py-2 pl-4">
                        <div className="flex items-center gap-2"><Bar pct={m.progress} /><span className="text-xs text-gray-600 dark:text-slate-300 w-8 text-right">{m.progress}%</span></div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        )}

        {/* Recent lab activity */}
        <Panel title="Recent lab activity" subtitle="Updates, requests and new members" icon={<Activity className="h-5 w-5" />}>
          {data.activity.length === 0 ? <Empty>No activity recorded yet.</Empty> : <ActivityFeed items={data.activity} />}
        </Panel>

        {/* Quick actions */}
        <Panel title="Quick actions" icon={<Zap className="h-5 w-5" />}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {hasPermission('manage_users') && <QuickLink to="/admin/users" icon={<UserCog className="h-5 w-5" />} title="Manage users" hint="Add or edit lab members" />}
            {hasPermission('approve_procurement') && <QuickLink to="/admin/procurement" icon={<ShoppingCart className="h-5 w-5" />} title="Review purchases" hint="Procurement requests" />}
            {hasPermission('approve_leaves') && <QuickLink to="/admin/leaves" icon={<Plane className="h-5 w-5" />} title="Leave approvals" hint="Pending leave requests" />}
            {hasPermission('create_inventory') && <QuickLink to="/inventory" icon={<PackagePlus className="h-5 w-5" />} title="Add inventory" hint="Equipment or consumables" />}
            {hasPermission('create_projects') && <QuickLink to="/projects?new=1" icon={<FolderPlus className="h-5 w-5" />} title="Create project" hint="Set up a new lab project" />}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Tile({ icon, label, value, note, tone, to }: { icon: JSX.Element; label: string; value: number; note: string; tone?: string; to?: string }) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-gray-500 dark:text-slate-400">
        {icon}
        <span className="text-xs font-medium">{label}</span>
      </div>
      <p className={`mt-2 text-3xl font-bold leading-none ${tone || 'text-gray-900 dark:text-slate-100'}`}>{value}</p>
      <p className="mt-1.5 text-[11px] text-gray-500 dark:text-slate-400 truncate" title={note}>{note}</p>
    </>
  );
  const cls = 'block bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl px-5 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
  return to ? <Link to={to} className={`${cls} hover:border-blue-300 dark:hover:border-blue-800 transition`}>{body}</Link> : <div className={cls}>{body}</div>;
}
