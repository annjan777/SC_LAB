import { Link } from 'react-router-dom';
import {
  AlertTriangle, BellRing, Boxes, CalendarDays, CalendarPlus, ClipboardCheck, ClipboardPlus, FolderKanban, History, Plane,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import TodayTodo from './TodayTodo';
import { ActivityFeed, ActivityItem, Empty, Panel, ProjectList, ProjectSummary, QuickLink } from './shared';

export interface UserOverview {
  scope: 'user';
  today: string;
  on_leave: { leave_type: string; from_date: string; to_date: string } | null;
  schedule: Array<{ kind: string; day: string; start: string | null; end: string | null; title: string; place: string; status: string; link: string }>;
  work: {
    total: number; active: number; due_today: number; overdue: number; completed_this_week: number; avg_progress: number | null;
    next_up: Array<{ id: string; issue_key: string; title: string; end_date: string; pct: number; state: string }>;
  };
  attention: Array<{ kind: string; severity: 'high' | 'medium' | 'low'; title: string; subject: string; detail: string; action: string; link: string }>;
  attention_total: number;
  activity: ActivityItem[];
  projects: ProjectSummary[];
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const longDate = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const KIND_LABEL: Record<string, string> = { facility: 'Facility booking', equipment: 'Equipment booking', milestone: 'Milestone due', work_due: 'Work item due' };

export default function UserDashboard({ data }: { data: UserOverview }) {
  const { hasPermission } = useAuth();
  const tomorrow = new Date(Date.parse(`${data.today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const days = [
    { label: 'Today', items: data.schedule.filter((s) => s.day === data.today) },
    { label: 'Tomorrow', items: data.schedule.filter((s) => s.day === tomorrow) },
  ];
  const w = data.work;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Today */}
      <Panel
        title="Today"
        subtitle={longDate(data.today)}
        icon={<CalendarDays className="h-5 w-5" />}
        className="lg:row-span-2"
      >
        {data.on_leave && (
          <p className="mb-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
            You&apos;re on approved {data.on_leave.leave_type} leave ({data.on_leave.from_date} to {data.on_leave.to_date}).
          </p>
        )}
        <TodayTodo />
        {/* Bookings and due dates only appear when there are some. */}
        {days.filter((d) => d.items.length > 0).map((d) => (
          <div key={d.label} className="mt-4 pt-3 border-t border-gray-100 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">Scheduled {d.label.toLowerCase()}</h3>
            {(
              <ol className="space-y-1">
                {d.items.map((s, i) => (
                  <li key={i}>
                    <Link to={s.link} className="grid grid-cols-[74px_1fr_auto] sm:grid-cols-[92px_1fr_auto] gap-2 sm:gap-3 items-start rounded-lg px-2 py-2 hover:bg-gray-50 dark:hover:bg-slate-800/60">
                      <span className="text-xs font-medium text-gray-600 dark:text-slate-300 pt-0.5">
                        {s.start ? `${time(s.start)}${s.end ? ` – ${time(s.end)}` : ''}` : 'Any time'}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-gray-900 dark:text-slate-100 truncate">{s.title}</span>
                        <span className="block text-xs text-gray-500 dark:text-slate-400 truncate">{KIND_LABEL[s.kind]} · {s.place}</span>
                      </span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md capitalize ${s.status === 'due' ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'}`}>
                        {s.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </Panel>

      {/* My Work */}
      <Panel title="My work" subtitle="Your assigned work items" icon={<ClipboardCheck className="h-5 w-5" />} action={{ label: 'View all', to: '/work-overview' }}>
        {w.total === 0 ? (
          <Empty>No work items yet. Create one from Quick access below.</Empty>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <Donut pct={w.avg_progress ?? 0} />
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 flex-1">
              <Stat label="Active items" value={w.active} />
              <Stat label="Due today" value={w.due_today} tone={w.due_today ? 'text-amber-600 dark:text-amber-400' : undefined} />
              <Stat label="Overdue" value={w.overdue} tone={w.overdue ? 'text-red-600 dark:text-red-400' : undefined} />
              <Stat label="Completed this week" value={w.completed_this_week} tone={w.completed_this_week ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
            </dl>
          </div>
        )}
        {w.next_up.length > 0 && (
          <ul className="mt-4 border-t border-gray-100 dark:border-slate-800 pt-3 space-y-1.5">
            {w.next_up.map((n) => (
              <li key={n.id}>
                <Link to={`/work-overview?workId=${n.id}`} className="flex items-center gap-2 text-sm hover:text-blue-600 dark:hover:text-blue-400">
                  <span className="font-mono text-[11px] text-gray-400">{n.issue_key}</span>
                  <span className="flex-1 truncate text-gray-800 dark:text-slate-200">{n.title}</span>
                  <span className={`text-xs ${n.end_date < data.today ? 'text-red-600 dark:text-red-400 font-medium' : 'text-gray-500 dark:text-slate-400'}`}>
                    due {new Date(`${n.end_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* Needs your attention */}
      <Panel
        title="Needs your attention"
        subtitle={data.attention_total > data.attention.length ? `Showing ${data.attention.length} of ${data.attention_total}` : 'Items that need an action from you'}
        icon={<BellRing className="h-5 w-5" />}
      >
        {data.attention.length === 0 ? (
          <Empty>You&apos;re all caught up.</Empty>
        ) : (
          <ul className="space-y-2">
            {data.attention.map((a, i) => (
              <li key={i} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${a.severity === 'high' ? 'border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20' : a.severity === 'medium' ? 'border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20' : 'border-gray-200 dark:border-slate-800'}`}>
                <AlertTriangle className={`h-4 w-4 mt-0.5 shrink-0 ${a.severity === 'high' ? 'text-red-500' : a.severity === 'medium' ? 'text-amber-500' : 'text-gray-400'}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-900 dark:text-slate-100">{a.title}</p>
                  <p className="text-xs text-gray-700 dark:text-slate-300 truncate">{a.subject}</p>
                  <p className="text-[11px] text-gray-500 dark:text-slate-400">{a.detail}</p>
                </div>
                <Link to={a.link} className="shrink-0 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline self-center">{a.action}</Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* Lab activity */}
      <Panel title="Lab activity" subtitle="Recent updates around your work and projects" icon={<History className="h-5 w-5" />}>
        {data.activity.length === 0 ? <Empty>No recent activity yet.</Empty> : <ActivityFeed items={data.activity} />}
      </Panel>

      {/* My projects */}
      <Panel
        title="My projects"
        subtitle="Projects you're part of"
        icon={<FolderKanban className="h-5 w-5" />}
        action={{ label: 'View all', to: '/my-projects' }}
      >
        {data.projects.length === 0 ? (
          <Empty>You&apos;re not on any project team yet.</Empty>
        ) : (
          <ProjectList projects={data.projects} limit={5} linkTo="/my-projects" />
        )}
      </Panel>

      {/* Quick access */}
      <Panel title="Quick access" subtitle="Common actions for your day" className="lg:col-span-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {hasPermission('create_work') && <QuickLink to="/work-overview?new=1" icon={<ClipboardPlus className="h-5 w-5" />} title="New work entry" hint="Create and track a task" />}
          {hasPermission('view_inventory') && <QuickLink to="/inventory" icon={<Boxes className="h-5 w-5" />} title="Request equipment" hint="Equipment or consumables" />}
          {hasPermission('view_facilities') && <QuickLink to="/facilities" icon={<CalendarPlus className="h-5 w-5" />} title="Book a facility" hint="Lab spaces and instruments" />}
          {hasPermission('create_leave_request') && <QuickLink to="/leaves" icon={<Plane className="h-5 w-5" />} title="Apply for leave" hint="Submit a leave request" />}
        </div>
      </Panel>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div>
      <dd className={`text-2xl font-bold leading-none ${tone || 'text-gray-900 dark:text-slate-100'}`}>{value}</dd>
      <dt className="text-xs text-gray-500 dark:text-slate-400 mt-1">{label}</dt>
    </div>
  );
}

function Donut({ pct }: { pct: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-[112px] w-[112px] shrink-0 self-center" role="img" aria-label={`Average progress ${pct}%`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-gray-100 dark:stroke-slate-800" />
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" strokeLinecap="round" className="stroke-blue-600"
          strokeDasharray={`${(c * pct) / 100} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-bold text-gray-900 dark:text-slate-100">{pct}%</span>
        <span className="text-[10px] text-gray-500 dark:text-slate-400">avg. progress</span>
      </div>
    </div>
  );
}
