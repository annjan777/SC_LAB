import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export interface ActivityItem {
  kind: string;
  at: string;
  subject: string | null;
  detail: string | null;
  actor: string | null;
  link: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  code: string | null;
  status: string;
  rag: string | null;
  health: string;
  closing_date: string | null;
  work_items: number;
  progress: number | null;
}

/** Card shell used by every dashboard section. */
export function Panel({
  title,
  subtitle,
  icon,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  action?: { label: string; to: string };
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col min-w-0 ${className}`}>
      <header className="flex items-start gap-3 px-5 pt-4 pb-3">
        {icon && <span className="mt-0.5 text-gray-400 dark:text-slate-500 shrink-0">{icon}</span>}
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] font-semibold text-gray-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {action && (
          <Link to={action.to} className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
            {action.label} <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </header>
      <div className="px-5 pb-4 flex-1 min-h-0">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-gray-500 dark:text-slate-400">{children}</p>;
}

export function Bar({ pct, tone = 'bg-blue-600' }: { pct: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

const HEALTH_STYLE: Record<string, string> = {
  'On Track': 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/50',
  'At Risk': 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/50',
  Overdue: 'text-red-700 bg-red-50 dark:text-red-300 dark:bg-red-950/50',
  Planning: 'text-blue-700 bg-blue-50 dark:text-blue-300 dark:bg-blue-950/50',
  'On Hold': 'text-gray-600 bg-gray-100 dark:text-slate-300 dark:bg-slate-800',
  Completed: 'text-gray-600 bg-gray-100 dark:text-slate-300 dark:bg-slate-800',
};

export function HealthBadge({ health }: { health: string }) {
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap ${HEALTH_STYLE[health] || HEALTH_STYLE['On Hold']}`}>
      {health}
    </span>
  );
}

/** Project rows with work-based progress. Progress is shown only when work items are filed under the project. */
export function ProjectList({ projects, limit, linkTo = '/projects' }: { projects: ProjectSummary[]; limit: number; linkTo?: string }) {
  return (
    <ul className="divide-y divide-gray-100 dark:divide-slate-800">
      {projects.slice(0, limit).map((p) => (
        <li key={p.id}>
          <Link to={linkTo} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(80px,140px)_auto] items-center gap-3 py-2.5 group">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">{p.title}</p>
              <p className="text-[11px] text-gray-500 dark:text-slate-400 font-mono truncate">{p.code}</p>
            </div>
            {p.progress !== null ? (
              <div className="hidden sm:flex items-center gap-2" title={`Completed work milestones across ${p.work_items} linked work item(s)`}>
                <Bar pct={p.progress} />
                <span className="text-xs text-gray-600 dark:text-slate-300 w-8 text-right">{p.progress}%</span>
              </div>
            ) : (
              <span className="hidden sm:block text-[11px] text-gray-400 dark:text-slate-500">{p.work_items ? 'No milestones yet' : 'No work items'}</span>
            )}
            <HealthBadge health={p.health} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const ACTIVITY_LABEL: Record<string, string> = {
  project_update: 'Project update posted',
  document: 'Document shared',
  comment: 'Comment on your work',
  new_member: 'New member added',
  work_created: 'Work item created',
  inventory_pending: 'Inventory request submitted',
  inventory_approved: 'Inventory request approved',
  inventory_issued: 'Inventory item issued',
  inventory_rejected: 'Inventory request rejected',
  inventory_returned: 'Inventory item returned',
  inventory_overdue: 'Inventory return overdue',
  inventory_cancelled: 'Inventory request cancelled',
  purchase_submitted: 'Purchase request submitted',
  purchase_approved: 'Purchase request approved',
  purchase_rejected: 'Purchase request rejected',
  purchase_ordered: 'Purchase ordered',
  purchase_in_transit: 'Purchase in transit',
  purchase_received: 'Purchase received',
  purchase_added_to_inventory: 'Purchase added to inventory',
  leave_pending: 'Leave request submitted',
  leave_approved: 'Leave approved',
  leave_rejected: 'Leave rejected',
};

const ACTIVITY_DOT: Record<string, string> = {
  project_update: 'bg-blue-500',
  document: 'bg-sky-500',
  comment: 'bg-violet-500',
  new_member: 'bg-emerald-500',
  work_created: 'bg-blue-500',
};

function timeAgo(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function ActivityFeed({ items }: { items: ActivityItem[] }) {
  return (
    <ol className="relative">
      {items.map((a, i) => {
        const dot = ACTIVITY_DOT[a.kind] || (a.kind.endsWith('rejected') || a.kind.endsWith('overdue') ? 'bg-red-500' : a.kind.endsWith('approved') || a.kind.endsWith('issued') || a.kind.endsWith('received') ? 'bg-emerald-500' : 'bg-amber-500');
        return (
          <li key={i} className="relative pl-5 pb-3 last:pb-0">
            {i < items.length - 1 && <span className="absolute left-[4px] top-3 bottom-0 w-px bg-gray-200 dark:bg-slate-700" aria-hidden />}
            <span className={`absolute left-0 top-1.5 h-[9px] w-[9px] rounded-full ${dot}`} aria-hidden />
            <Link to={a.link} className="flex items-start gap-3 group">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-gray-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                  {ACTIVITY_LABEL[a.kind] || a.kind.replace(/_/g, ' ')}
                </p>
                <p className="text-xs text-gray-600 dark:text-slate-300 truncate">
                  {[a.subject, a.detail].filter(Boolean).join(' · ')}
                </p>
                {a.actor && <p className="text-[11px] text-gray-400 dark:text-slate-500 truncate">by {a.actor}</p>}
              </div>
              <time className="text-[11px] text-gray-400 dark:text-slate-500 whitespace-nowrap" dateTime={a.at}>{timeAgo(a.at)}</time>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

export function QuickLink({ to, icon, title, hint }: { to: string; icon: ReactNode; title: string; hint: string }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 rounded-lg border border-gray-200 dark:border-slate-800 px-3 py-2.5 hover:border-blue-300 hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition group"
    >
      <span className="text-blue-600 dark:text-blue-400 shrink-0">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-gray-900 dark:text-slate-100">{title}</span>
        <span className="block text-[11px] text-gray-500 dark:text-slate-400 truncate">{hint}</span>
      </span>
      <ArrowRight className="h-4 w-4 text-gray-300 group-hover:text-blue-500 shrink-0" />
    </Link>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-5 py-4 text-sm text-red-800 dark:text-red-200 flex items-center justify-between gap-3">
      Couldn&apos;t load the dashboard.
      <button type="button" onClick={onRetry} className="font-semibold underline">Try again</button>
    </div>
  );
}
