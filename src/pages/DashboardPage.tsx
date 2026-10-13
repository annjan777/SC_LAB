import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import UserDashboard, { UserOverview } from '../components/dashboard/UserDashboard';
import AdminDashboard, { AdminOverview } from '../components/dashboard/AdminDashboard';
import { LoadError } from '../components/dashboard/shared';

// The server decides which dashboard this account gets (and what each section may contain).
export default function DashboardPage() {
  const [data, setData] = useState<UserOverview | AdminOverview | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const { data: res, error: err } = await api.get<UserOverview | AdminOverview>('/api/dashboard/overview', { tz });
    if (err || !res) setError(true);
    else {
      setError(false);
      setData(res);
    }
    setRefreshing(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isAdmin = data?.scope === 'admin';

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">
            {!data ? 'Dashboard' : isAdmin ? 'Lab operations overview' : 'Your lab workspace'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-slate-400">
            {!data ? '' : isAdmin ? 'Monitor lab activity, approvals, resources and project health.' : 'A snapshot of what needs your attention.'}
          </p>
        </div>
        {data && (
          <button type="button" onClick={load} disabled={refreshing} aria-label="Refresh dashboard" title="Refresh"
            className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      {error && <LoadError onRetry={load} />}
      {!data && !error && (
        <div className="flex items-center justify-center py-16">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600" />
        </div>
      )}
      {data && (data.scope === 'admin' ? <AdminDashboard data={data} /> : <UserDashboard data={data} />)}
    </div>
  );
}
