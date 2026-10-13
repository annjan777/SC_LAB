import { query } from '../config/database.js';

/**
 * Project access, project-level milestones and milestone-to-achievement links. Idempotent; runs at boot
 * after ensureOperationalSchema.
 *
 * - project_members: who is mapped to a project and the six per-project ticks. Source of truth for
 *   My Projects and per-project access (global RBAC permissions still apply on top).
 * - project_milestones: admin-planned deliverables, separate from work_milestones.
 * - assigned_works.project_id: real link from a work item to its project (project_name stays as the label,
 *   and holds free text for "Others" entries, which have no project_id).
 * - project_achievements source columns: manual vs work-milestone entries, one row per completion event.
 */
export async function ensureProjectSchema(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS project_members (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      can_view boolean NOT NULL DEFAULT true,
      can_view_overview boolean NOT NULL DEFAULT true,
      can_view_team_funding boolean NOT NULL DEFAULT false,
      can_submit_progress boolean NOT NULL DEFAULT true,
      can_manage_milestones boolean NOT NULL DEFAULT false,
      can_manage_access boolean NOT NULL DEFAULT false,
      granted_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now(),
      UNIQUE (project_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
    -- New mappings don't show funding by default; existing members keep what they could already see (backfill).
    ALTER TABLE project_members ALTER COLUMN can_view_team_funding SET DEFAULT false;

    CREATE TABLE IF NOT EXISTS project_milestones (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title text NOT NULL,
      description text,
      planned_start date,
      target_date date,
      responsible_user_id uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
      responsible_name text,
      priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
      status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'delayed', 'on_hold')),
      completion_pct integer NOT NULL DEFAULT 0 CHECK (completion_pct BETWEEN 0 AND 100),
      remarks text,
      completed_at timestamptz,
      created_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_project_milestones_project ON project_milestones(project_id, target_date);

    ALTER TABLE assigned_works ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_assigned_works_project ON assigned_works(project_id);

    -- completion_count numbers completion events; completion_recorded says the current completion already
    -- has its Achieved to Date entry (cleared when the milestone is reopened).
    ALTER TABLE work_milestones ADD COLUMN IF NOT EXISTS completion_count integer NOT NULL DEFAULT 0;
    ALTER TABLE work_milestones ADD COLUMN IF NOT EXISTS completion_recorded boolean NOT NULL DEFAULT false;

    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'manual';
    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS source_milestone_id uuid REFERENCES work_milestones(id) ON DELETE SET NULL;
    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS source_work_id uuid REFERENCES assigned_works(id) ON DELETE SET NULL;
    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS completion_seq integer;
    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS completed_at timestamptz;
    ALTER TABLE project_achievements ADD COLUMN IF NOT EXISTS reopened_at timestamptz;
    -- One timeline entry per completion event of a work milestone (retries hit this and do nothing).
    CREATE UNIQUE INDEX IF NOT EXISTS uq_project_achievements_completion
      ON project_achievements(source_milestone_id, completion_seq) WHERE source_type = 'work_milestone';

    INSERT INTO permissions (name, display_name, description, category) VALUES
      ('view_project_progress', 'View Project Progress', 'Can open the Project Progress page (user-wise and project-wise work progress)', 'projects')
    ON CONFLICT (name) DO NOTHING;
    INSERT INTO role_permissions (role_id, permission_id)
    SELECT r.id, p.id FROM roles r JOIN permissions p ON p.name = 'view_project_progress'
    WHERE LOWER(r.name) IN ('admin', 'super_admin')
    ON CONFLICT DO NOTHING;
  `);

  // Project codes are unique (case-insensitive). The API checks first, but only an index stops two simultaneous
  // saves; it is skipped with a warning while legacy rows still share a code, so boot never fails on old data.
  const dupCodes = await query(
    `SELECT LOWER(TRIM(project_code)) AS code FROM projects WHERE COALESCE(TRIM(project_code), '') <> '' GROUP BY 1 HAVING COUNT(*) > 1`
  );
  if (dupCodes.rows.length === 0) {
    await query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_project_code ON projects (LOWER(TRIM(project_code))) WHERE COALESCE(TRIM(project_code), '') <> ''`);
  } else {
    console.warn(`[projects] ${dupCodes.rows.length} project code(s) are used by more than one project; unique index not created until they are fixed`);
  }

  // One-time backfills. Later runs must not re-add access an admin removed.
  await query(`CREATE TABLE IF NOT EXISTS app_migrations (key text PRIMARY KEY, applied_at timestamptz DEFAULT now())`);
  const done = async (key: string) => (await query(`SELECT 1 FROM app_migrations WHERE key = $1`, [key])).rows.length > 0;

  if (!(await done('project_members_backfill_v1'))) {
    // Same membership rule My Projects used before: team entry by id or email, name-only legacy
    // team entries, or named PI / accountable owner. Defaults keep what members could already see.
    await query(`
      INSERT INTO project_members (project_id, user_id, can_view_team_funding)
      SELECT DISTINCT p.id, up.id, true
      FROM projects p
      JOIN user_profiles up ON (
           p.team @> jsonb_build_array(jsonb_build_object('id', up.id::text))
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p.team, '[]'::jsonb)) m
                   WHERE LOWER(TRIM(m->>'email')) = LOWER(TRIM(up.email))
                      OR (m->>'id' IS NULL AND m->>'email' IS NULL AND LOWER(TRIM(m->>'name')) = LOWER(TRIM(up.full_name))))
        OR LOWER(TRIM(COALESCE(p.faculty_lead_pi, ''))) = LOWER(TRIM(up.full_name))
        OR LOWER(TRIM(COALESCE(p.accountable_owner_poc, ''))) = LOWER(TRIM(up.full_name)))
      ON CONFLICT (project_id, user_id) DO NOTHING`);
    await query(`INSERT INTO app_migrations (key) VALUES ('project_members_backfill_v1') ON CONFLICT DO NOTHING`);
  }

  if (!(await done('work_project_link_backfill_v1'))) {
    // Link existing work items whose project name matches exactly one project title.
    await query(`
      UPDATE assigned_works aw SET project_id = m.id
      FROM (SELECT LOWER(TRIM(project_title)) AS t, MIN(id::text)::uuid AS id FROM projects
            GROUP BY LOWER(TRIM(project_title)) HAVING COUNT(*) = 1) m
      WHERE aw.project_id IS NULL AND LOWER(TRIM(aw.project_name)) = m.t`);
    // Completed milestones before this release count as their first completion.
    // Milestones completed before this release count as recorded, so no back-dated timeline entries appear.
    await query(`UPDATE work_milestones SET completion_count = GREATEST(completion_count, 1), completion_recorded = true WHERE status = 'completed'`);
    await query(`INSERT INTO app_migrations (key) VALUES ('work_project_link_backfill_v1') ON CONFLICT DO NOTHING`);
  }
}
