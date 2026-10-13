import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { api } from '../lib/api';

interface ProjectOption {
  id: string;
  project_title: string;
  tracker_id?: string;
  status?: string;
}

const OTHERS = '__others__';

/**
 * Searchable Project picker for work entries. The server decides which projects are offered
 * (all for admins, the member's own projects otherwise). "Others (Not in the list)" keeps free
 * text, and any saved value that isn't in the list opens in Others mode so edits never lose it.
 */
export default function ProjectCombobox({
  value,
  projectId,
  onChange,
  required,
  id = 'work-project',
}: {
  value: string;
  /** Linked project id, if any. A project id given before the name (e.g. ?project=) preselects it. */
  projectId?: string | null;
  onChange: (name: string, projectId: string | null) => void;
  required?: boolean;
  id?: string;
}) {
  const [options, setOptions] = useState<ProjectOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [othersMode, setOthersMode] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<ProjectOption[]>('/api/work/project-options').then(({ data }) => {
      setOptions(Array.isArray(data) ? data : []);
      setLoaded(true);
    });
  }, []);

  // A saved value that isn't one of the offered projects is an "Others" entry.
  useEffect(() => {
    if (!loaded) return;
    const preset = projectId && options.find((o) => o.id === projectId);
    if (preset && !value) {
      onChange(preset.project_title, preset.id);
      return;
    }
    const v = value.trim().toLowerCase();
    if (!v) return;
    setOthersMode(!projectId && !options.some((o) => o.project_title.trim().toLowerCase() === v));
  }, [loaded, options, value, projectId]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? options.filter((o) => `${o.project_title} ${o.tracker_id || ''}`.toLowerCase().includes(q))
      : options;
  }, [options, query]);

  const pick = (opt: ProjectOption | typeof OTHERS) => {
    if (opt === OTHERS) {
      setOthersMode(true);
      onChange(options.some((o) => o.project_title === value) ? '' : value, null);
    } else {
      setOthersMode(false);
      onChange(opt.project_title, opt.id);
    }
    setOpen(false);
    setQuery('');
  };

  const label = othersMode ? 'Others (Not in the list)' : value || 'Select a project';
  const inputCls =
    'w-full px-3 py-2 h-[42px] bg-white dark:bg-slate-900 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-slate-100 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm placeholder-gray-400 dark:placeholder-slate-500';

  return (
    <div ref={boxRef} className="relative space-y-2">
      <button
        type="button"
        id={id}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${inputCls} flex items-center justify-between text-left`}
      >
        <span className={`truncate ${!value && !othersMode ? 'text-gray-400 dark:text-slate-500' : ''}`}>{label}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
      </button>

      {open && (
        <div className="absolute z-50 left-0 right-0 top-[46px] rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl">
          <div className="p-2 border-b border-gray-100 dark:border-slate-800 relative">
            <Search className="h-4 w-4 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects…"
              aria-label="Search projects"
              className="w-full pl-8 pr-2 py-1.5 text-sm rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto py-1 text-sm">
            {!loaded && <li className="px-3 py-2 text-gray-400">Loading projects…</li>}
            {loaded && filtered.length === 0 && (
              <li className="px-3 py-2 text-gray-400">
                {options.length === 0 ? 'No projects assigned to you' : 'No matching projects'}
              </li>
            )}
            {filtered.map((o) => {
              const selected = !othersMode && (projectId ? o.id === projectId : o.project_title === value);
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => pick(o)}
                    className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-blue-50 dark:hover:bg-slate-800 text-gray-800 dark:text-slate-200"
                  >
                    <span className="flex-1 min-w-0 truncate">{o.project_title}</span>
                    {o.tracker_id && <span className="text-[11px] font-mono text-gray-400">{o.tracker_id}</span>}
                    {selected && <Check className="h-4 w-4 text-blue-600" />}
                  </button>
                </li>
              );
            })}
            <li className="border-t border-gray-100 dark:border-slate-800 mt-1 pt-1">
              <button
                type="button"
                role="option"
                aria-selected={othersMode}
                onClick={() => pick(OTHERS)}
                className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-blue-50 dark:hover:bg-slate-800 font-medium text-blue-700 dark:text-blue-300"
              >
                <span className="flex-1">Others (Not in the list)</span>
                {othersMode && <Check className="h-4 w-4" />}
              </button>
            </li>
          </ul>
        </div>
      )}

      {othersMode && (
        <input
          type="text"
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value, null)}
          placeholder="Type the project name"
          aria-label="Project name (not in the list)"
          className={inputCls}
        />
      )}
      {/* Keeps native "required" validation working when a list project is the source of truth. */}
      {required && !othersMode && (
        <input tabIndex={-1} aria-hidden className="sr-only" required value={value} onChange={() => {}} />
      )}
    </div>
  );
}
