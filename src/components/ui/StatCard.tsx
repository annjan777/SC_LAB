import React, { ReactNode } from 'react';
import { LucideIcon } from 'lucide-react';

export interface StatCardProps {
  title: string;
  value: string | number;
  icon?: LucideIcon;
  subtitle?: ReactNode;
  /** Colours the number only (warnings, overdue); the tile itself stays neutral like the dashboard tiles. */
  color?: 'blue' | 'emerald' | 'amber' | 'purple' | 'red' | 'indigo' | 'gray';
  onClick?: () => void;
  /** Marks the tile as the active filter when tiles act as filters. */
  active?: boolean;
  className?: string;
}

const VALUE_TONE: Record<NonNullable<StatCardProps['color']>, string> = {
  blue: 'text-gray-900 dark:text-slate-100',
  gray: 'text-gray-900 dark:text-slate-100',
  indigo: 'text-gray-900 dark:text-slate-100',
  purple: 'text-gray-900 dark:text-slate-100',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  amber: 'text-amber-600 dark:text-amber-400',
  red: 'text-red-600 dark:text-red-400',
};

/** KPI tile with the same anatomy as the dashboard tiles: icon + label, big number, one-line note. */
export const StatCard: React.FC<StatCardProps> = ({
  title, value, icon: Icon, subtitle, color = 'blue', onClick, active = false, className = '',
}) => {
  const body = (
    <>
      <div className="flex items-center gap-2 text-gray-500 dark:text-slate-400">
        {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
        <span className="text-xs font-medium truncate">{title}</span>
      </div>
      <p className={`mt-2 text-3xl font-bold leading-none ${VALUE_TONE[color]}`}>{value}</p>
      {subtitle && <div className="mt-1.5 text-[11px] text-gray-500 dark:text-slate-400 truncate">{subtitle}</div>}
    </>
  );
  const cls = `block w-full text-left bg-white dark:bg-slate-900 border rounded-xl px-5 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
    active ? 'border-blue-500 ring-1 ring-blue-500' : 'border-gray-200 dark:border-slate-800'
  } ${className}`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`${cls} hover:border-blue-300 dark:hover:border-blue-800 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
};
