import {
  AlertTriangle, BarChart3, Bell, Briefcase, CalendarDays, CheckCircle2, Clock, LifeBuoy, Package, ShoppingCart, XCircle,
} from 'lucide-react';

// One icon set for notification types (bell dropdown and Notifications page), matched by type family.
function pick(type: string) {
  const t = type || '';
  if (t.includes('rejected')) return { Icon: XCircle, tone: 'text-red-600 bg-red-50 dark:text-red-300 dark:bg-red-950/50' };
  if (t.startsWith('purchase') || t === 'procurement') return { Icon: ShoppingCart, tone: 'text-blue-600 bg-blue-50 dark:text-blue-300 dark:bg-blue-950/50' };
  if (t.startsWith('leave')) return { Icon: CalendarDays, tone: 'text-violet-600 bg-violet-50 dark:text-violet-300 dark:bg-violet-950/50' };
  if (t.includes('return_due') || t.includes('overdue')) return { Icon: Clock, tone: 'text-amber-600 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/50' };
  if (t.includes('approved')) return { Icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/50' };
  if (t.startsWith('inventory')) return { Icon: Package, tone: 'text-sky-600 bg-sky-50 dark:text-sky-300 dark:bg-sky-950/50' };
  if (t === 'problem_reported') return { Icon: AlertTriangle, tone: 'text-amber-600 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/50' };
  if (t === 'support_requested') return { Icon: LifeBuoy, tone: 'text-red-600 bg-red-50 dark:text-red-300 dark:bg-red-950/50' };
  if (t === 'progress_updated') return { Icon: BarChart3, tone: 'text-blue-600 bg-blue-50 dark:text-blue-300 dark:bg-blue-950/50' };
  if (t.startsWith('work')) return { Icon: Briefcase, tone: 'text-blue-600 bg-blue-50 dark:text-blue-300 dark:bg-blue-950/50' };
  return { Icon: Bell, tone: 'text-gray-500 bg-gray-100 dark:text-slate-300 dark:bg-slate-800' };
}

export function NotificationIcon({ type, size = 'md' }: { type: string; size?: 'sm' | 'md' }) {
  const { Icon, tone } = pick(type);
  const box = size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-9 w-9 rounded-lg';
  return (
    <span className={`inline-flex items-center justify-center shrink-0 ${box} ${tone}`} aria-hidden>
      <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]'} />
    </span>
  );
}
