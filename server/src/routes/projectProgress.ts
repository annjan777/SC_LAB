import { Router, Request, Response } from 'express';
import { query } from '../config/database.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { syncOverdueMilestones } from './work.js';
import { PROJECT_PROGRESS_COLUMNS, PROJECT_PROGRESS_JOINS, canViewAllProjects } from '../services/projectAccess.js';

const router = Router();

/**
 * GET /api/project-progress
 * Everything the Project Progress page needs in one payload (lab scale: tens of projects, hundreds of items).
 * Needs view_project_progress (admins have it). Viewers without global project access only get the projects
 * they are mapped to, and only work items filed under those projects.
 *
 * Progress rules (same as Project Tracker / My Projects / dashboards):
 *  - work progress of a project or member = completed work milestones / all work milestones;
 *  - plan progress of a project = completed project milestones / all project milestones.
 */
router.get('/', authenticate, requirePermission('view_project_progress'), async (req: Request, res: Response) => {
  try {
    await syncOverdueMilestones();
    const u = req.user!;
    const all = canViewAllProjects(u);
    const scopeProjects = all ? '' : 'WHERE p.id IN (SELECT project_id FROM project_members WHERE user_id = $1 AND can_view)';
    const params = all ? [] : [u.id];

    const projects = await query(
      `SELECT p.id, p.project_title, p.project_code, p.tracker_id, p.status, p.rag_status,
              p.closing_date::text AS closing_date, ${PROJECT_PROGRESS_COLUMNS},
              (SELECT COUNT(*)::int FROM project_members pm WHERE pm.project_id = p.id) AS member_count
       FROM projects p ${PROJECT_PROGRESS_JOINS} ${scopeProjects}
       ORDER BY p.project_title`,
      params
    );
    const ids = projects.rows.map((p: any) => p.id);

    const [works, members, mapping, planMilestones, recent] = await Promise.all([
      query(
        `SELECT aw.id, aw.issue_key, aw.work_title, aw.project_id, aw.project_name, aw.user_id, aw.priority, aw.admin_status,
                aw.start_date::text AS start_date, aw.end_date::text AS end_date, aw.updated_at,
                COUNT(wm.id)::int AS milestones, COUNT(wm.id) FILTER (WHERE wm.status = 'completed')::int AS milestones_done,
                COUNT(wm.id) FILTER (WHERE wm.status = 'delayed')::int AS milestones_delayed,
                (SELECT MAX(update_date)::text FROM progress_updates pu WHERE pu.work_id = aw.id) AS last_update,
                COALESCE((SELECT completion_percentage FROM progress_updates pu WHERE pu.work_id = aw.id
                          ORDER BY update_date DESC, created_at DESC LIMIT 1), 0)::int AS pct
         FROM assigned_works aw LEFT JOIN work_milestones wm ON wm.work_id = aw.id
         ${all ? '' : 'WHERE aw.project_id = ANY($1::uuid[])'}
         GROUP BY aw.id ORDER BY aw.end_date NULLS LAST`,
        all ? [] : [ids]
      ),
      query(
        `SELECT up.id, up.full_name, up.department, up.designation, up.user_role
         FROM user_profiles up WHERE up.user_role <> 'super_admin' AND COALESCE(up.is_active, true) ORDER BY up.full_name`
      ),
      query('SELECT project_id, user_id FROM project_members WHERE project_id = ANY($1::uuid[])', [ids]),
      query(
        `SELECT pm.id, pm.project_id, pm.title, pm.status, pm.completion_pct, pm.target_date::text AS target_date,
                (pm.status <> 'completed' AND pm.target_date < CURRENT_DATE) AS is_overdue,
                COALESCE(up.full_name, pm.responsible_name) AS responsible
         FROM project_milestones pm LEFT JOIN user_profiles up ON up.id = pm.responsible_user_id
         WHERE pm.project_id = ANY($1::uuid[]) ORDER BY pm.target_date NULLS LAST`,
        [ids]
      ),
      query(
        `SELECT pa.id, pa.project_id, pa.author_name, pa.message, pa.created_at, pa.source_type, pa.reopened_at, pa.source_work_id
         FROM project_achievements pa WHERE pa.project_id = ANY($1::uuid[]) ORDER BY pa.created_at DESC LIMIT 200`,
        [ids]
      ),
    ]);

    res.json({
      projects: projects.rows,
      members: members.rows,
      mapping: mapping.rows,
      works: works.rows,
      plan_milestones: planMilestones.rows,
      recent: recent.rows,
    });
  } catch (err: any) {
    console.error('[PROJECT PROGRESS] error:', err);
    res.status(500).json({ error: 'Failed to load project progress' });
  }
});

export default router;
