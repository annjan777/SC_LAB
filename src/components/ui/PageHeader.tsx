import React, { ReactNode } from 'react';

export interface PageHeaderProps {
  title: ReactNode;
  /** One line under the title saying what the page is for (same style as the dashboard and Work Overview). */
  subtitle?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** The page title row used by every screen: title + subtitle on the left, page actions on the right. */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  action,
  children,
  className = '',
}) => {
  return (
    <div className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5 ${className}`}>
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-slate-100 leading-tight">
          {title}
        </h1>
        {subtitle && <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
      </div>
      {(action || children) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {action}
          {children}
        </div>
      )}
    </div>
  );
};
