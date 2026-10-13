import { useState, useEffect, useRef } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Edit2,
  Trash2,
  Send,
  AlertTriangle,
  CheckCircle2,
  FileText,
  ExternalLink,
  MessageSquare,
  UserPlus,
  Download,
  Eye,
  Upload,
  MoreVertical,
  ListChecks,
  Flag,
  RotateCcw,
  ClipboardList,
  Plus,
} from 'lucide-react';
import { api, getStoredToken } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Project, ProjectAccess, ProjectAchievement, ProjectMilestone, RAG_OPTIONS } from '../types/project';
import { Link } from 'react-router-dom';
import ProjectMilestones, { MilestoneStatusBadge } from './projects/ProjectMilestones';
import ProjectAccessPanel from './projects/ProjectAccessPanel';
import { Button } from './ui';
import ProposalPreviewModal from './ProposalPreviewModal';

type Tab = 'overview' | 'milestones' | 'timeline' | 'team' | 'mywork' | 'actions' | 'documents' | 'compliance';

export interface MyWorkItem { id: string; issue_key: string; work_title: string; end_date: string | null; admin_status: string; milestones: number; milestones_done: number }

interface ProjectDetailPanelProps {
  project: Project;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onProjectUpdated: (project: Project) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onBack?: () => void; // small screens: return to the list
  /** My Projects: the viewer's ticks on this project. Omitted in the Project Tracker (global permissions apply). */
  access?: ProjectAccess;
  myWork?: MyWorkItem[];
}

const pct = (done?: number, total?: number) => (total ? Math.round(((done || 0) / total) * 100) : null);

// Date-only strings (YYYY-MM-DD) are parsed as UTC, so format them in UTC to avoid an off-by-one day.
export const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const dt = new Date(d.length === 10 ? `${d}T00:00:00Z` : d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', ...(d.length === 10 ? { timeZone: 'UTC' } : {}) });
};

const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const relTime = (d: string) => {
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  if (mins < 43200) return `${Math.floor(mins / 1440)}d ago`;
  return fmtDate(d);
};

export function Avatar({ name, external, size = 'md' }: { name: string; external?: boolean; size?: 'sm' | 'md' }) {
  const s = size === 'sm' ? 'w-6 h-6 text-[10px]' : 'w-9 h-9 text-sm';
  return (
    <div
      className={`${s} rounded-full flex items-center justify-center font-semibold text-white flex-shrink-0 ${external ? 'bg-amber-600' : 'bg-blue-600'}`}
      title={name}
    >
      {(name || '?').charAt(0).toUpperCase()}
    </div>
  );
}

export function RagBadge({ rag }: { rag: string }) {
  const cfg = RAG_OPTIONS.find((r) => r.value === rag) || RAG_OPTIONS[3];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cfg.bg} ${cfg.color}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {rag}
    </span>
  );
}

export function DaysBadge({ days }: { days?: number | null }) {
  if (days === null || days === undefined) return null;
  const cls =
    days < 0
      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'
      : days <= 30
        ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
  return (
    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${cls}`}>
      {days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Due today' : `${days}d left`}
    </span>
  );
}

const card = 'bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl';
const cardTitle = 'text-sm font-semibold text-gray-900 dark:text-slate-100';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] sm:grid-cols-[150px_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-gray-500 dark:text-slate-400">{label}</dt>
      <dd className="text-gray-900 dark:text-slate-100 min-w-0 break-words">{children}</dd>
    </div>
  );
}

function EditLink({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 rounded-md hover:bg-gray-50 dark:hover:bg-slate-800 transition"
    >
      <Edit2 className="w-3 h-3" /> Edit
    </button>
  );
}

export default function ProjectDetailPanel({
  project,
  onEdit,
  onDelete,
  onProjectUpdated,
  onPrev,
  onNext,
  onBack,
  access,
  myWork = [],
}: ProjectDetailPanelProps) {
  const { user, hasPermission } = useAuth();
  const memberView = !!access;
  const canEdit = !memberView && hasPermission('edit_projects');
  const canDelete = !memberView && hasPermission('delete_projects');
  // Tracker: admins / add_project_achievement; My Projects: anyone mapped to the project.
  const canAddAchievement = memberView ? access!.member : hasPermission('add_project_achievement');
  const canManageMilestones = memberView ? access!.can_manage_milestones : hasPermission('edit_projects');
  const canManageAccess = memberView ? access!.can_manage_access : hasPermission('edit_projects');
  const showOverview = memberView ? access!.can_view_overview : true;
  const showTeamFunding = memberView ? access!.can_view_team_funding : true;

  const [tab, setTab] = useState<Tab>(showOverview ? 'overview' : 'timeline');
  const [milestones, setMilestones] = useState<ProjectMilestone[]>([]);
  const [msLoading, setMsLoading] = useState(false);
  const loadMilestones = () => {
    if (!showOverview) return;
    setMsLoading(true);
    api.get<ProjectMilestone[]>(`/api/projects/${project.id}/milestones`)
      .then(({ data }) => setMilestones(Array.isArray(data) ? data : []))
      .finally(() => setMsLoading(false));
  };
  useEffect(() => {
    setMilestones([]);
    loadMilestones();
  }, [project.id, showOverview]);
  useEffect(() => {
    if (!showOverview && (tab === 'overview' || tab === 'milestones')) setTab('timeline');
  }, [showOverview, tab]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [achievements, setAchievements] = useState<ProjectAchievement[]>([]);
  const [achLoading, setAchLoading] = useState(false);
  const [newText, setNewText] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setAchievements([]);
    setMenuOpen(false);
    setAchLoading(true);
    api
      .get(`/api/projects/${project.id}/achievements`)
      .then(({ data }) => !cancelled && setAchievements(Array.isArray(data) ? data : []))
      .catch((err) => console.error('Failed to load achievements:', err))
      .finally(() => !cancelled && setAchLoading(false));
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  const days = project.days_to_close ?? null;
  const sinceUpdate = project.days_since_update ?? null;
  const hasProposal = !!(project.proposal_file_path || project.proposal_filename || project.proposal_link);
  const team = Array.isArray(project.team) ? project.team : [];

  const postUpdate = async () => {
    const msg = newText.trim();
    if (!msg) return;
    try {
      setPosting(true);
      setPostError('');
      const { data, error } = await api.post(`/api/projects/${project.id}/achievements`, { message: msg });
      if (error || !data) throw error || new Error('Failed to post update');
      setAchievements((prev) => [...prev, data as ProjectAchievement]);
      setNewText('');
      onProjectUpdated({
        ...project,
        last_weekly_update: new Date().toISOString().split('T')[0],
        days_since_update: 0,
        achievement_count: (project.achievement_count || 0) + 1,
        latest_achievement_text: msg,
        latest_achievement_date: new Date().toISOString(),
      });
    } catch (err: any) {
      setPostError(err?.message || 'Failed to post update');
    } finally {
      setPosting(false);
    }
  };

  const deleteUpdate = async (achId: string) => {
    if (!window.confirm('Delete this update?')) return;
    const { error } = await api.delete(`/api/projects/${project.id}/achievements/${achId}`);
    if (error) return alert(error.message || 'Failed to delete update');
    setAchievements((prev) => prev.filter((a) => a.id !== achId));
  };

  const downloadProposal = () => {
    if (project.proposal_file_path || project.proposal_filename) {
      const a = document.createElement('a');
      a.href = `/api/projects/${project.id}/proposal-document/download?token=${encodeURIComponent(getStoredToken() || '')}`;
      a.setAttribute('download', project.proposal_filename || `${project.tracker_id}_Proposal.pdf`);
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else if (project.proposal_link) {
      window.open(project.proposal_link, '_blank', 'noopener,noreferrer');
    }
  };

  const uploadProposal = async (file: File) => {
    try {
      setUploading(true);
      const fd = new FormData();
      fd.append('file', file);
      const { data, error } = await api.upload<Project>(`/api/projects/${project.id}/proposal-document`, fd);
      if (error || !data) throw error || new Error('Upload failed');
      onProjectUpdated({ ...project, ...data });
    } catch (err: any) {
      alert(err?.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  // Automatic checks shown alongside the manually recorded data gaps.
  const autoFlags: { level: 'red' | 'amber'; text: string }[] = [];
  if (!project.project_code) autoFlags.push({ level: 'amber', text: 'Project code is missing.' });
  if (!project.closing_date) autoFlags.push({ level: 'amber', text: 'Closing date is not set.' });
  if (!project.faculty_lead_pi) autoFlags.push({ level: 'amber', text: 'Faculty Lead / PI is not assigned.' });
  if (!project.accountable_owner_poc) autoFlags.push({ level: 'amber', text: 'Accountable owner (POC) is not assigned.' });
  if (days !== null && days < 0) autoFlags.push({ level: 'red', text: `Project closed ${Math.abs(days)} days ago but is still ${project.status}.` });
  else if (days !== null && days <= 30) autoFlags.push({ level: 'amber', text: `Closing in ${days} days.` });
  if (sinceUpdate === null) autoFlags.push({ level: 'amber', text: 'No weekly update has been recorded.' });
  else if (sinceUpdate > 14) autoFlags.push({ level: 'red', text: `No update for ${sinceUpdate} days.` });
  else if (sinceUpdate > 7) autoFlags.push({ level: 'amber', text: `Weekly update overdue (${sinceUpdate} days since last update).` });
  if (project.overdue_actions > 0) autoFlags.push({ level: 'red', text: `${project.overdue_actions} overdue action(s).` });
  if (project.rag_status === 'Red') autoFlags.push({ level: 'red', text: 'RAG status is Red.' });

  const tabs = ([
    showOverview && { id: 'overview', label: 'Overview' },
    showOverview && { id: 'milestones', label: 'Milestones', count: milestones.length },
    { id: 'timeline', label: 'Achieved to Date', count: achievements.length || project.achievement_count || 0 },
    (showTeamFunding || canManageAccess) && { id: 'team', label: canManageAccess ? 'Team & Access' : 'Team', count: team.length },
    memberView && { id: 'mywork', label: 'My work', count: myWork.length },
    !memberView && { id: 'actions', label: 'Actions', count: project.open_actions || 0 },
    !memberView && { id: 'documents', label: 'Documents' },
    !memberView && { id: 'compliance', label: 'Compliance & Flags', count: autoFlags.length + (project.data_gaps_flags ? 1 : 0) },
  ].filter(Boolean)) as { id: Tab; label: string; count?: number }[];
  const workPct = pct(project.work_milestones_done, project.work_milestones);
  const planPct = pct(project.plan_done, project.plan_total);
  const horizon = new Date(Date.now() + 183 * 86400000).toISOString().slice(0, 10);
  const upcoming = milestones.filter((m) => m.status !== 'completed' && (!m.target_date || m.target_date <= horizon));

  const iconBtn =
    'p-2 rounded-lg border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition';

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 pt-5 pb-0 border-b border-gray-200 dark:border-slate-800">
        {onBack && (
          <button onClick={onBack} className="lg:hidden mb-3 inline-flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400">
            <ArrowLeft className="w-4 h-4" /> All projects
          </button>
        )}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400">{project.tracker_id}</span>
              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900">
                {project.status}
              </span>
              <RagBadge rag={project.rag_status} />
            </div>
            <h2 className="mt-2 text-xl sm:text-2xl font-bold text-gray-900 dark:text-slate-100 leading-tight">{project.project_title}</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400 flex items-center gap-1.5">
              {showTeamFunding ? project.funding_agency || 'No funding agency' : project.project_code}
              {project.proposal_link && (
                <a href={project.proposal_link} target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400" title="Open proposal link">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </p>
          </div>

          <div className="flex flex-col items-end gap-3 flex-shrink-0">
            <div className="flex items-center gap-2">
              <button className={iconBtn} onClick={onPrev} disabled={!onPrev} title="Previous project" aria-label="Previous project">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button className={iconBtn} onClick={onNext} disabled={!onNext} title="Next project" aria-label="Next project">
                <ChevronRight className="w-4 h-4" />
              </button>
              {canEdit && (
                <button onClick={() => onEdit(project)} className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 transition">
                  <Edit2 className="w-4 h-4" /> Edit
                </button>
              )}
              {(canEdit || canDelete) && (
                <div className="relative">
                  <button className={iconBtn} onClick={() => setMenuOpen((o) => !o)} aria-label="More actions" aria-expanded={menuOpen}>
                    <MoreVertical className="w-4 h-4" />
                  </button>
                  {menuOpen && (
                    <div className="absolute right-0 mt-1 w-44 z-20 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-lg py-1 text-sm">
                      {canEdit && (
                        <button onClick={() => { setMenuOpen(false); onEdit(project); }} className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2">
                          <Edit2 className="w-4 h-4" /> Edit project
                        </button>
                      )}
                      {canDelete && (
                        <button onClick={() => { setMenuOpen(false); onDelete(project); }} className="w-full text-left px-3 py-2 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 flex items-center gap-2">
                          <Trash2 className="w-4 h-4" /> Delete project
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {days !== null && (
              <div
                className={`hidden sm:flex items-center gap-2.5 px-3 py-2 rounded-lg border ${
                  days < 0
                    ? 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300'
                    : days <= 30
                      ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-300'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-300'
                }`}
              >
                <Calendar className="w-5 h-5" />
                <div className="leading-tight">
                  <div className="text-sm font-semibold">
                    {days < 0 ? `${Math.abs(days)} days overdue` : days === 0 ? 'Closes today' : `${days} days left`}
                  </div>
                  <div className="text-[11px] opacity-80">Closes on {fmtDate(project.closing_date)}</div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Tabs */}
        <nav className="mt-4 -mb-px flex gap-1 overflow-x-auto" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                tab === t.id
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
              {!!t.count && <span className="ml-1.5 text-[11px] px-1.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-400">{t.count}</span>}
            </button>
          ))}
        </nav>
      </div>

      {/* Body */}
      <div key={`${project.id}-${tab}`} className="flex-1 overflow-y-auto p-4 sm:p-6 bg-gray-50/60 dark:bg-slate-950/40 pt-fade-in">
        {tab === 'overview' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <section className={`${card} p-4`}>
              <h3 className={`${cardTitle} mb-2`}>Project Information</h3>
              <dl>
                <Row label="Tracker ID"><span className="font-mono">{project.tracker_id}</span></Row>
                <Row label="Project Code">{project.project_code || <span className="text-gray-400">—</span>}</Row>
                <Row label="Title">{project.project_title}</Row>
                {showTeamFunding && <Row label="Funding Agency">{project.funding_agency || '—'}</Row>}
                <Row label="Category">{project.category || '—'}</Row>
                <Row label="Status">{project.status}</Row>
                <Row label="RAG"><RagBadge rag={project.rag_status} /></Row>
                {!memberView && <Row label="Project Proposal">
                  {hasProposal ? (
                    <button onClick={() => setPreviewOpen(true)} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline">
                      View Document <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="text-gray-400">No document</span>
                  )}
                </Row>}
              </dl>
            </section>

            <section className={`${card} p-4`}>
              <h3 className={`${cardTitle} mb-2`}>Key Dates</h3>
              <dl>
                <Row label="Start Date">{fmtDate(project.start_date)}</Row>
                <Row label="Closing Date">{fmtDate(project.closing_date)}</Row>
                <Row label="Days to Close">{days === null ? '—' : <DaysBadge days={days} />}</Row>
                <Row label="Last Funder Review">{fmtDate(project.last_funder_review)}</Row>
                <Row label="Last Weekly Update">{fmtDate(project.last_weekly_update)}</Row>
                <Row label="Days Since Update">
                  {sinceUpdate === null ? '—' : (
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${sinceUpdate > 7 ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900' : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'}`}>
                      {sinceUpdate === 0 ? 'Today' : `${sinceUpdate} days ago`}
                    </span>
                  )}
                </Row>
                <Row label="Update Status">{project.update_status || '—'}</Row>
              </dl>
            </section>

            <section className={`${card} p-4`}>
              <div className="flex items-center justify-between mb-2">
                <h3 className={cardTitle}>Project Overview</h3>
                {canEdit && <EditLink onClick={() => onEdit(project)} />}
              </div>
              <p className="text-sm text-gray-700 dark:text-slate-300 whitespace-pre-wrap">{project.overview || 'No overview provided.'}</p>
            </section>

            <section className={`${card} p-4`}>
              <div className="flex items-center justify-between mb-3">
                <h3 className={cardTitle}>Upcoming milestones (next 3 – 6 months)</h3>
                <button onClick={() => setTab('milestones')} className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
                  {canManageMilestones ? 'Manage' : 'View all'}
                </button>
              </div>
              {msLoading ? (
                <p className="text-sm text-gray-400">Loading…</p>
              ) : upcoming.length === 0 ? (
                <p className="text-sm text-gray-500">No upcoming milestones planned.</p>
              ) : (
                <ul className="space-y-2">
                  {upcoming.slice(0, 5).map((m) => (
                    <li key={m.id} className="flex items-center gap-2 text-sm">
                      <span className="flex-1 min-w-0 truncate text-gray-800 dark:text-slate-200">{m.title}</span>
                      <MilestoneStatusBadge m={m} />
                      <span className={`text-xs w-20 text-right ${m.is_overdue ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{fmtDate(m.target_date)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {project.plan_next_phase && (
                <details className="mt-3 text-xs text-gray-500 dark:text-slate-400">
                  <summary className="cursor-pointer">Earlier plan notes</summary>
                  <p className="mt-1 whitespace-pre-wrap">{project.plan_next_phase}</p>
                </details>
              )}
            </section>

            <section className={`${card} p-4 xl:col-span-2`}>
              <h3 className={`${cardTitle} mb-3`}>Progress</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div title="Completed milestones of work items filed under this project, out of all their milestones">
                  <div className="flex justify-between text-xs text-gray-500 dark:text-slate-400 mb-1">
                    <span>Work progress</span>
                    <span>{workPct === null ? 'No work milestones yet' : `${project.work_milestones_done}/${project.work_milestones} work milestones · ${workPct}%`}</span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-blue-600 rounded-full" style={{ width: `${workPct ?? 0}%` }} /></div>
                  <p className="mt-1 text-[11px] text-gray-400">{project.work_items || 0} linked work item(s)</p>
                </div>
                <div title="Completed project milestones out of all planned project milestones">
                  <div className="flex justify-between text-xs text-gray-500 dark:text-slate-400 mb-1">
                    <span>Plan progress</span>
                    <span>{planPct === null ? 'No project milestones yet' : `${project.plan_done}/${project.plan_total} project milestones · ${planPct}%`}</span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-emerald-500 rounded-full" style={{ width: `${planPct ?? 0}%` }} /></div>
                  {!!project.plan_overdue && <p className="mt-1 text-[11px] text-red-600">{project.plan_overdue} milestone(s) overdue</p>}
                </div>
              </div>
            </section>

            {showTeamFunding && <div className="xl:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-4">
              <section className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className={cardTitle}>Faculty Lead / PI</h3>
                  {canEdit && <EditLink onClick={() => onEdit(project)} />}
                </div>
                {project.faculty_lead_pi ? (
                  <div className="flex items-center gap-2.5"><Avatar name={project.faculty_lead_pi} /><span className="text-sm font-medium">{project.faculty_lead_pi}</span></div>
                ) : <span className="text-sm text-gray-400">—</span>}
              </section>
              <section className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className={cardTitle}>Accountable Owner (POC)</h3>
                  {canEdit && <EditLink onClick={() => onEdit(project)} />}
                </div>
                {project.accountable_owner_poc ? (
                  <div className="flex items-center gap-2.5"><Avatar name={project.accountable_owner_poc} /><span className="text-sm font-medium break-all">{project.accountable_owner_poc}</span></div>
                ) : <span className="text-sm text-gray-400">—</span>}
              </section>
              <section className={`${card} p-4`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className={cardTitle}>Team ({team.length})</h3>
                  {canEdit && (
                    <button onClick={() => onEdit(project)} className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 rounded-md hover:bg-blue-50 dark:hover:bg-blue-950/40">
                      <UserPlus className="w-3 h-3" /> Add Member
                    </button>
                  )}
                </div>
                {team.length ? (
                  <div className="space-y-2">
                    {team.slice(0, 3).map((m, i) => (
                      <div key={m.id || i} className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={m.name} external={m.is_external} />
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{m.name}</div>
                          <div className="text-xs text-gray-500 truncate">{m.is_external ? 'External member' : m.email || 'SCLAB member'}</div>
                        </div>
                      </div>
                    ))}
                    {team.length > 3 && (
                      <button onClick={() => setTab('team')} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">+{team.length - 3} more</button>
                    )}
                  </div>
                ) : <span className="text-sm text-gray-400">No team members assigned.</span>}
              </section>
            </div>}

            {showTeamFunding && <section className={`${card} p-4`}>
              <div className="flex items-center justify-between mb-1">
                <h3 className={cardTitle}>Staff on Payroll</h3>
                {canEdit && <EditLink onClick={() => onEdit(project)} />}
              </div>
              <div className="text-2xl font-semibold text-gray-900 dark:text-slate-100">{project.staff_on_payroll || '0'}</div>
            </section>}

            {!memberView && <section className={`p-4 rounded-xl border ${project.data_gaps_flags ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900' : card}`}>
              <div className="flex items-center justify-between mb-1">
                <h3 className={`text-sm font-semibold flex items-center gap-1.5 ${project.data_gaps_flags ? 'text-amber-800 dark:text-amber-300' : 'text-gray-900 dark:text-slate-100'}`}>
                  {project.data_gaps_flags ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                  Data Gaps / Compliance Flags
                </h3>
                {canEdit && <EditLink onClick={() => onEdit(project)} />}
              </div>
              <p className={`text-sm whitespace-pre-wrap ${project.data_gaps_flags ? 'text-amber-800 dark:text-amber-200' : 'text-gray-500'}`}>
                {project.data_gaps_flags || 'No data gaps recorded.'}
              </p>
            </section>}
          </div>
        )}

        {tab === 'milestones' && (
          <ProjectMilestones projectId={project.id} milestones={milestones} loading={msLoading} canManage={canManageMilestones} onChanged={loadMilestones} />
        )}

        {tab === 'mywork' && (
          <div className="max-w-3xl space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-gray-500 dark:text-slate-400">Your work items filed under this project. Completing their milestones updates the project progress and Achieved to Date.</p>
              {access?.can_submit_progress && (
                <Link to={`/work-overview?new=1&project=${project.id}`} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700">
                  <Plus className="w-4 h-4" /> New work entry
                </Link>
              )}
            </div>
            {myWork.length === 0 ? (
              <div className="text-center py-10 text-sm text-gray-500 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-gray-300 dark:border-slate-700">
                <ClipboardList className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                {access?.can_submit_progress ? 'No work items yet. Create one to report progress on this project.' : 'You are not set up to submit progress on this project.'}
              </div>
            ) : (
              <ul className="space-y-2">
                {myWork.map((w) => {
                  const p = pct(w.milestones_done, w.milestones);
                  return (
                    <li key={w.id}>
                      <Link to={`/work-overview?workId=${w.id}`} className={`${card} p-3 flex items-center gap-3 hover:border-blue-300`}>
                        <span className="font-mono text-[11px] text-gray-400">{w.issue_key}</span>
                        <span className="flex-1 min-w-0 truncate text-sm font-medium text-gray-900 dark:text-slate-100">{w.work_title}</span>
                        <span className="text-xs text-gray-500">{w.milestones ? `${w.milestones_done}/${w.milestones} milestones` : 'No milestones'}</span>
                        {p !== null && <span className="text-xs font-semibold w-10 text-right text-gray-700 dark:text-slate-200">{p}%</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {tab === 'timeline' && (
          <div className="max-w-3xl space-y-4">
            {canAddAchievement ? (
              <form
                className={`${card} p-3`}
                onSubmit={(e) => {
                  e.preventDefault();
                  postUpdate();
                }}
              >
                <label htmlFor="progress-update" className="text-sm font-semibold text-gray-900 dark:text-slate-100">Achieved to date</label>
                <textarea
                  id="progress-update"
                  rows={3}
                  value={newText}
                  disabled={posting}
                  onChange={(e) => setNewText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      postUpdate();
                    }
                  }}
                  placeholder="Post a progress update, e.g. Prototype testing completed for Module X"
                  className="mt-2 w-full px-3 py-2 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg text-sm text-gray-900 dark:text-slate-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                />
                {postError && <p className="text-xs text-rose-600 mt-1">{postError}</p>}
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-gray-400">Enter to post · Shift+Enter for a new line · Saved with your name and the time</span>
                  <Button type="submit" size="sm" disabled={posting || !newText.trim()} leftIcon={<Send className="w-3.5 h-3.5" />}>
                    {posting ? 'Posting…' : 'Post update'}
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-gray-500 bg-gray-100 dark:bg-slate-800 rounded-lg p-3">{memberView ? 'Only members mapped to this project can post updates.' : 'You can view updates but need the add_project_achievement permission to post them.'}</p>
            )}

            {achLoading ? (
              <p className="text-sm text-gray-500 py-8 text-center">Loading updates…</p>
            ) : achievements.length === 0 ? (
              <div className="text-center py-12">
                <MessageSquare className="w-10 h-10 text-gray-300 dark:text-slate-700 mx-auto mb-2" />
                <p className="text-sm text-gray-500">No updates recorded yet.</p>
              </div>
            ) : (
              <ol className="relative border-l border-gray-200 dark:border-slate-800 ml-4 space-y-4">
                {[...achievements]
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                  .map((a) => (
                    <li key={a.id} className="ml-6">
                      <span className="absolute -left-4 mt-1"><Avatar name={a.author_name} size="sm" /></span>
                      <div className={`${card} p-3`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-sm">
                            <span className="font-semibold text-gray-900 dark:text-slate-100">{a.author_name}</span>
                            {a.user_id === user?.id && <span className="ml-1.5 text-[10px] px-1.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">You</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            <time className="text-xs text-gray-400" dateTime={a.created_at} title={fmtDateTime(a.created_at)}>{relTime(a.created_at)}</time>
                            {a.source_type === 'work_milestone' && (
                              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${a.reopened_at ? 'bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-slate-400' : 'bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300'}`}
                                title={a.reopened_at ? `Reopened on ${fmtDateTime(a.reopened_at)}` : 'Added automatically when the work milestone was completed'}>
                                {a.reopened_at ? <RotateCcw className="w-3 h-3" /> : <Flag className="w-3 h-3" />} Milestone{a.reopened_at ? ' · reopened' : ''}
                              </span>
                            )}
                            {((a.source_type !== 'work_milestone' && a.user_id === user?.id) || canEdit || canDelete) && (
                              <button onClick={() => deleteUpdate(a.id)} className="text-gray-300 hover:text-rose-500" title="Delete update" aria-label="Delete update">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className={`mt-1 text-sm whitespace-pre-wrap ${a.reopened_at ? 'text-gray-400 line-through' : 'text-gray-700 dark:text-slate-300'}`}>{a.message}</p>
                        {a.source_type === 'work_milestone' && a.source_work_id && (
                          <Link to={`${memberView ? '/work-overview' : '/admin/work-overview'}?workId=${a.source_work_id}`} className="mt-1 inline-block text-[11px] text-blue-600 dark:text-blue-400 hover:underline">
                            Open {a.source_issue_key || 'work item'}
                          </Link>
                        )}
                        <div className="mt-1 text-[11px] text-gray-400">{fmtDateTime(a.created_at)}</div>
                      </div>
                    </li>
                  ))}
              </ol>
            )}
          </div>
        )}

        {tab === 'team' && (
          <div className="max-w-5xl space-y-4">
            {showTeamFunding && <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <section className={`${card} p-4`}>
                <div className="text-xs text-gray-500 mb-2">Faculty Lead / PI</div>
                {project.faculty_lead_pi ? <div className="flex items-center gap-2.5"><Avatar name={project.faculty_lead_pi} /><span className="text-sm font-medium">{project.faculty_lead_pi}</span></div> : <span className="text-sm text-gray-400">—</span>}
              </section>
              <section className={`${card} p-4`}>
                <div className="text-xs text-gray-500 mb-2">Accountable Owner (POC)</div>
                {project.accountable_owner_poc ? <div className="flex items-center gap-2.5"><Avatar name={project.accountable_owner_poc} /><span className="text-sm font-medium break-all">{project.accountable_owner_poc}</span></div> : <span className="text-sm text-gray-400">—</span>}
              </section>
            </div>
            <section className={card}>
              <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-slate-800">
                <h3 className={cardTitle}>Project Team ({team.length})</h3>
                {canEdit && <Button size="sm" variant="outline" onClick={() => onEdit(project)} leftIcon={<UserPlus className="w-3.5 h-3.5" />}>Add Member</Button>}
              </div>
              {team.length ? (
                <ul className="divide-y divide-gray-100 dark:divide-slate-800">
                  {team.map((m, i) => (
                    <li key={m.id || i} className="flex items-center gap-3 px-4 py-3">
                      <Avatar name={m.name} external={m.is_external} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{m.name}</div>
                        <div className="text-xs text-gray-500 truncate">{m.email || '—'}</div>
                      </div>
                      <span className={`text-[11px] px-2 py-0.5 rounded-md border ${m.is_external ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                        {m.is_external ? 'External' : 'SCLAB'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="px-4 py-6 text-sm text-gray-400">No team members assigned.</p>}
              <div className="px-4 py-3 border-t border-gray-100 dark:border-slate-800 text-sm text-gray-600 dark:text-slate-400">
                Staff on payroll: <strong className="text-gray-900 dark:text-slate-100">{project.staff_on_payroll || '0'}</strong>
              </div>
            </section>
            </>}
            {canManageAccess && (
              <ProjectAccessPanel
                projectId={project.id}
                onSaved={async () => {
                  if (memberView) return onProjectUpdated(project);
                  const { data } = await api.get<Project>(`/api/projects/${project.id}`);
                  if (data) onProjectUpdated(data);
                }}
              />
            )}
          </div>
        )}

        {tab === 'actions' && (
          <div className="max-w-3xl space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <section className={`${card} p-4`}>
                <div className="text-xs text-gray-500">Open actions</div>
                <div className="text-3xl font-semibold text-blue-600 dark:text-blue-400 mt-1">{project.open_actions || 0}</div>
              </section>
              <section className={`${card} p-4`}>
                <div className="text-xs text-gray-500">Overdue actions</div>
                <div className={`text-3xl font-semibold mt-1 ${project.overdue_actions ? 'text-rose-600' : 'text-gray-400'}`}>{project.overdue_actions || 0}</div>
              </section>
            </div>
            <section className={`${card} p-4 flex items-start gap-3`}>
              <ListChecks className="w-5 h-5 text-gray-400 flex-shrink-0 mt-0.5" />
              <div className="text-sm text-gray-600 dark:text-slate-400">
                Action counts are recorded on the project and reviewed at each weekly update.
                {canEdit && <> <button onClick={() => onEdit(project)} className="text-blue-600 dark:text-blue-400 hover:underline">Update counts</button></>}
              </div>
            </section>
          </div>
        )}

        {tab === 'documents' && (
          <div className="max-w-3xl space-y-4">
            <section className={`${card} p-4`}>
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/40 flex items-center justify-center flex-shrink-0">
                  <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className={cardTitle}>Project Proposal</div>
                  <div className="text-sm text-gray-500 truncate">
                    {project.proposal_filename || (project.proposal_link ? 'External link' : 'No document uploaded')}
                    {project.proposal_file_size ? ` · ${project.proposal_file_size > 1048576 ? `${(project.proposal_file_size / 1048576).toFixed(1)} MB` : `${Math.round(project.proposal_file_size / 1024)} KB`}` : ''}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {hasProposal && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setPreviewOpen(true)} leftIcon={<Eye className="w-3.5 h-3.5" />}>View</Button>
                        <Button size="sm" variant="outline" onClick={downloadProposal} leftIcon={<Download className="w-3.5 h-3.5" />}>
                          {project.proposal_file_path || project.proposal_filename ? 'Download' : 'Open link'}
                        </Button>
                      </>
                    )}
                    {canEdit && (
                      <>
                        <input
                          ref={fileRef}
                          type="file"
                          accept=".pdf,.docx,.doc,.txt,.xlsx,.pptx"
                          className="hidden"
                          onChange={(e) => e.target.files?.[0] && uploadProposal(e.target.files[0])}
                        />
                        <Button size="sm" variant="ghost" disabled={uploading} onClick={() => fileRef.current?.click()} leftIcon={<Upload className="w-3.5 h-3.5" />}>
                          {uploading ? 'Uploading…' : project.proposal_filename ? 'Replace' : 'Upload'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </section>
            <p className="text-xs text-gray-400">Other project documents are kept in the Repository.</p>
          </div>
        )}

        {tab === 'compliance' && (
          <div className="max-w-3xl space-y-4">
            <section className={`p-4 rounded-xl border ${project.data_gaps_flags ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900' : card}`}>
              <div className="flex items-center justify-between mb-1">
                <h3 className={cardTitle}>Recorded data gaps</h3>
                {canEdit && <EditLink onClick={() => onEdit(project)} />}
              </div>
              <p className="text-sm whitespace-pre-wrap text-gray-700 dark:text-slate-300">{project.data_gaps_flags || 'None recorded.'}</p>
            </section>
            <section className={card}>
              <h3 className={`${cardTitle} px-4 pt-4`}>Automatic checks</h3>
              {autoFlags.length ? (
                <ul className="p-4 space-y-2">
                  {autoFlags.map((f, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <AlertTriangle className={`w-4 h-4 mt-0.5 flex-shrink-0 ${f.level === 'red' ? 'text-rose-600' : 'text-amber-500'}`} />
                      <span className="text-gray-700 dark:text-slate-300">{f.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-4 text-sm text-emerald-700 flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> All checks passed.</p>
              )}
            </section>
          </div>
        )}
      </div>

      {previewOpen && <ProposalPreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} project={project} />}
    </div>
  );
}
