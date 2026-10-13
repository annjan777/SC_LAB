import { Request } from 'express';
import { query } from '../config/database.js';

/**
 * Per-project access. Global RBAC permissions (Settings) still apply and come first:
 *  - admin / super_admin, or edit_projects: every tick on every project.
 *  - view_projects: the three viewing ticks on every project (Project Tracker users).
 * Everyone else gets exactly the ticks stored for them in project_members.
 */
export const PROJECT_TICKS = [
  'can_view',
  'can_view_overview',
  'can_view_team_funding',
  'can_submit_progress',
  'can_manage_milestones',
  'can_manage_access',
] as const;
export type ProjectTick = (typeof PROJECT_TICKS)[number];
export type ProjectAccess = Record<ProjectTick, boolean> & { member: boolean };

type Db = { query: (text: string, params?: any[]) => Promise<any> };
type AuthUser = NonNullable<Request['user']>;

export const isAdminRole = (u: AuthUser) => u.user_role === 'admin' || u.user_role === 'super_admin';
export const canManageAllProjects = (u: AuthUser) => isAdminRole(u) || u.permissions.has('edit_projects');
export const canViewAllProjects = (u: AuthUser) => canManageAllProjects(u) || u.permissions.has('view_projects');

const NONE: ProjectAccess = {
  can_view: false, can_view_overview: false, can_view_team_funding: false,
  can_submit_progress: false, can_manage_milestones: false, can_manage_access: false, member: false,
};

export function combineAccess(u: AuthUser, row: Partial<Record<ProjectTick, boolean>> | null): ProjectAccess {
  if (canManageAllProjects(u)) {
    return { can_view: true, can_view_overview: true, can_view_team_funding: true, can_submit_progress: true,
      can_manage_milestones: true, can_manage_access: true, member: !!row };
  }
  const own = row && row.can_view ? row : null; // without "view project" no other tick applies
  const globalView = canViewAllProjects(u);
  return {
    can_view: globalView || !!own,
    can_view_overview: globalView || !!own?.can_view_overview,
    can_view_team_funding: globalView || !!own?.can_view_team_funding,
    can_submit_progress: !!own?.can_submit_progress,
    can_manage_milestones: !!own?.can_manage_milestones,
    can_manage_access: !!own?.can_manage_access,
    member: !!row,
  };
}

/** Access for one project, or null when the project does not exist. */
export async function getProjectAccess(u: AuthUser, projectId: string, db: Db = { query }): Promise<ProjectAccess | null> {
  const r = await db.query(
    `SELECT p.id, pm.can_view, pm.can_view_overview, pm.can_view_team_funding, pm.can_submit_progress,
            pm.can_manage_milestones, pm.can_manage_access, pm.id AS member_id
     FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $2
     WHERE p.id = $1`,
    [projectId, u.id]
  );
  if (!r.rows[0]) return null;
  return combineAccess(u, r.rows[0].member_id ? r.rows[0] : null);
}

/** Reply 404 / 403 and return null unless the user has `tick` on the project. */
export async function requireProjectTick(req: Request, res: any, projectId: string, tick: ProjectTick): Promise<ProjectAccess | null> {
  const access = await getProjectAccess(req.user!, projectId);
  if (!access) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  // Someone who cannot even view the project learns nothing about it.
  if (!access.can_view) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  if (!access[tick]) {
    res.status(403).json({ error: 'You do not have access to this part of the project' });
    return null;
  }
  return access;
}

/** Remove fields the viewer is not allowed to see. */
export function redactProject(p: any, a: ProjectAccess) {
  const out: any = {
    id: p.id, tracker_id: p.tracker_id, project_code: p.project_code, project_title: p.project_title,
    status: p.status, rag_status: p.rag_status,
  };
  if (a.can_view_overview) {
    for (const k of ['category', 'overview', 'plan_next_phase', 'start_date', 'closing_date', 'last_weekly_update',
      'update_status', 'open_actions', 'overdue_actions', 'proposal_link', 'proposal_filename', 'days_to_close', 'days_since_update']) out[k] = p[k];
  }
  if (a.can_view_team_funding) {
    for (const k of ['funding_agency', 'faculty_lead_pi', 'accountable_owner_poc', 'team', 'staff_on_payroll', 'last_funder_review']) out[k] = p[k];
  }
  return out;
}

/**
 * Progress columns for `projects p` (append after FROM projects p):
 *  - work_*: milestones of work items linked to the project (project_id). Work progress =
 *    completed work milestones / all work milestones; items without milestones are counted
 *    in work_items but do not move the ratio.
 *  - plan_*: project-level milestones planned by admins; plan progress = completed / total.
 */
export const PROJECT_PROGRESS_JOINS = `
  LEFT JOIN LATERAL (
    SELECT COUNT(DISTINCT aw.id)::int AS work_items,
           COUNT(wm.id)::int AS work_milestones,
           COUNT(wm.id) FILTER (WHERE wm.status = 'completed')::int AS work_milestones_done
    FROM assigned_works aw LEFT JOIN work_milestones wm ON wm.work_id = aw.id
    WHERE aw.project_id = p.id
  ) wprog ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS plan_total,
           COUNT(*) FILTER (WHERE pm.status = 'completed')::int AS plan_done,
           COUNT(*) FILTER (WHERE pm.status <> 'completed' AND pm.target_date < CURRENT_DATE)::int AS plan_overdue
    FROM project_milestones pm WHERE pm.project_id = p.id
  ) pprog ON true`;
export const PROJECT_PROGRESS_COLUMNS =
  'wprog.work_items, wprog.work_milestones, wprog.work_milestones_done, pprog.plan_total, pprog.plan_done, pprog.plan_overdue';

export const ratio = (done: number, total: number) => (total ? Math.round((done / total) * 100) : null);

export { NONE as NO_PROJECT_ACCESS };
