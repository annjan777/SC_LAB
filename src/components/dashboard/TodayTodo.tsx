import { FormEvent, useEffect, useRef, useState } from 'react';
import { Check, History, Trash2 } from 'lucide-react';
import { dailyTodoService } from '../../services/dailyTodoService';
import { DailyTodoItem } from '../../types/todo';

// The floating Daily To-Do button and this card stay in step through these window events.
export const TODO_CHANGED = 'sclab:todo-changed';
export const OPEN_TODO = 'sclab:open-todo';

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Today's private to-do list, editable in place (Notes style: type, Enter, next line). */
export default function TodayTodo() {
  const [items, setItems] = useState<DailyTodoItem[] | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const today = localToday();

  const load = () =>
    dailyTodoService.getDayTasks(today)
      .then((d) => setItems(d.items || []))
      .catch(() => setError('Could not load your to-do list'));

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener(TODO_CHANGED, onChange);
    return () => window.removeEventListener(TODO_CHANGED, onChange);
  }, []);

  const changed = () => window.dispatchEvent(new Event(TODO_CHANGED));

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const title = text.trim();
    if (!title) return;
    setText('');
    try {
      const created = await dailyTodoService.addTask(today, title);
      setItems((prev) => [...(prev || []), created]);
      changed();
    } catch {
      setText(title);
      setError('Could not add the task');
    }
    inputRef.current?.focus();
  };

  const toggle = async (t: DailyTodoItem) => {
    setItems((prev) => prev!.map((x) => (x.id === t.id ? { ...x, is_completed: !t.is_completed } : x)));
    try {
      await dailyTodoService.updateTask(t.id, { is_completed: !t.is_completed });
      changed();
    } catch {
      setItems((prev) => prev!.map((x) => (x.id === t.id ? t : x)));
    }
  };

  const remove = async (t: DailyTodoItem) => {
    setItems((prev) => prev!.filter((x) => x.id !== t.id));
    try {
      await dailyTodoService.deleteTask(t.id);
      changed();
    } catch {
      load();
    }
  };

  const done = (items || []).filter((t) => t.is_completed).length;

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-gray-500 dark:text-slate-400">
          {items && items.length > 0 ? `${done} of ${items.length} done` : 'Private to you'}
        </span>
        <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_TODO))}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
          <History className="h-3.5 w-3.5" /> History &amp; carry forward
        </button>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">{error}</p>}
      {items === null ? (
        <p className="text-sm text-gray-400 py-2">Loading…</p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((t) => (
            <li key={t.id} className="group flex items-center gap-3 rounded-lg px-1.5 py-1.5 hover:bg-gray-50 dark:hover:bg-slate-800/50">
              <button type="button" onClick={() => toggle(t)} aria-label={t.is_completed ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`}
                className={`h-5 w-5 shrink-0 rounded-full flex items-center justify-center ${t.is_completed ? 'bg-emerald-500 text-white' : 'border-2 border-gray-300 dark:border-slate-600 hover:border-blue-500'}`}>
                {t.is_completed && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </button>
              <span className={`flex-1 min-w-0 text-sm break-words ${t.is_completed ? 'line-through text-gray-400' : 'text-gray-800 dark:text-slate-100'}`}>{t.title}</span>
              <button type="button" onClick={() => remove(t)} aria-label={`Delete "${t.title}"`}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-gray-300 hover:text-red-500">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
          <li>
            <form onSubmit={add} className="flex items-center gap-3 px-1.5 py-1.5">
              <span className="h-5 w-5 shrink-0 rounded-full border-2 border-gray-300 dark:border-slate-600" aria-hidden />
              <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} aria-label="New task for today"
                placeholder={items.length === 0 ? 'Start typing a task…' : 'New task'}
                className="flex-1 bg-transparent text-sm text-gray-800 dark:text-slate-100 placeholder-gray-400 focus:outline-none" />
            </form>
          </li>
        </ul>
      )}
    </div>
  );
}
