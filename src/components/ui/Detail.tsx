import { ReactNode } from 'react';

/** Labelled group of key/value rows, as used in the Project Tracker and Work Overview detail panes. */
export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">{title}</h3>
      <dl className="rounded-lg border border-gray-200 dark:border-slate-800 divide-y divide-gray-100 dark:divide-slate-800">{children}</dl>
    </section>
  );
}

/** One key/value row; rows with no value are left out so empty fields don't pad the panel. */
export function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="grid grid-cols-[minmax(110px,35%)_1fr] gap-3 px-3.5 py-2.5 text-sm">
      <dt className="text-gray-500 dark:text-slate-400">{label}</dt>
      <dd className="text-gray-900 dark:text-slate-100 min-w-0 break-words">{value}</dd>
    </div>
  );
}
