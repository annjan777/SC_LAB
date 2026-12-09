import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface PersonOption {
  value: string;
  label: string;
  /** Extra text shown faded and searched too, e.g. email or department. */
  detail?: string;
}

/**
 * Searchable people picker, sorted A–Z. Same look as ProjectCombobox; replaces native <select>s,
 * which had no search and kept people in creation order.
 */
export default function PersonSelect({
  options,
  value,
  onChange,
  placeholder = 'Select a person',
  emptyOption,
  extraOptions = [],
  required,
  id,
  ariaLabel,
  searchPlaceholder = 'Search by name…',
  className = '',
}: {
  options: PersonOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Label of a first item that selects '' (e.g. "Unassigned", "Everyone"). */
  emptyOption?: string;
  /** Fixed items listed after the people, e.g. "Others". */
  extraOptions?: PersonOption[];
  required?: boolean;
  id?: string;
  ariaLabel?: string;
  searchPlaceholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const sorted = useMemo(
    () => [...options].sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })),
    [options]
  );

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const people = q ? sorted.filter((o) => `${o.label} ${o.detail || ''}`.toLowerCase().includes(q)) : sorted;
    return [...(emptyOption && !q ? [{ value: '', label: emptyOption }] : []), ...people, ...extraOptions];
  }, [sorted, query, emptyOption, extraOptions]);

  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const current = [...options, ...extraOptions].find((o) => o.value === value);
  const showPlaceholder = !current && !(value === '' && emptyOption);
  const label = current?.label ?? (value === '' && emptyOption ? emptyOption : placeholder);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery('');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) pick(items[active].value); }
    // Stop here so a surrounding dialog's Escape handler doesn't close the whole form.
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  const trigger =
    className ||
    'w-full px-3 py-2 h-[42px] bg-white dark:bg-slate-900 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-slate-100 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm';

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${trigger} flex items-center justify-between gap-2 text-left`}
      >
        <span className={`truncate ${showPlaceholder ? 'text-gray-400 dark:text-slate-500' : ''}`}>{label}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
      </button>

      {open && (
        <div className="absolute z-50 left-0 top-full mt-1 w-full min-w-[16rem] rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
          <div className="p-2 border-b border-gray-100 dark:border-slate-800 relative">
            <Search className="h-4 w-4 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <ul ref={listRef} role="listbox" className="max-h-60 overflow-y-auto py-1 text-sm">
            {items.length === 0 && <li className="px-3 py-2 text-gray-400">No one matches “{query}”</li>}
            {items.map((o, i) => {
              const selected = o.value === value && !(o.value === '' && !emptyOption);
              const isExtra = extraOptions.includes(o);
              return (
                <li key={`${o.value}-${i}`} className={isExtra && extraOptions[0] === o ? 'border-t border-gray-100 dark:border-slate-800 mt-1 pt-1' : ''}>
                  <button
                    type="button"
                    role="option"
                    data-i={i}
                    aria-selected={selected}
                    onClick={() => pick(o.value)}
                    onMouseEnter={() => setActive(i)}
                    className={`w-full px-3 py-2 flex items-center gap-2 text-left text-gray-800 dark:text-slate-200 ${i === active ? 'bg-blue-50 dark:bg-slate-800' : ''} ${isExtra ? 'font-medium text-blue-700 dark:text-blue-300' : ''}`}
                  >
                    <span className="flex-1 min-w-0 truncate">
                      {o.label}
                      {o.detail && <span className="ml-1.5 text-xs text-gray-400 dark:text-slate-500">{o.detail}</span>}
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-blue-600" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Keeps native "required" form validation working. */}
      {required && <input tabIndex={-1} aria-hidden className="sr-only" required value={value} onChange={() => {}} />}
    </div>
  );
}
