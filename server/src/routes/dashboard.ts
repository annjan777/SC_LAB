import { Router, Request, Response } from 'express';
import { query } from '../config/database.js';
import { authenticate } from '../middleware/auth.js';
import { syncOverdueMilestones } from './work.js';
import { PROJECT_PROGRESS_COLUMNS, PROJECT_PROGRESS_JOINS, ratio } from '../services/projectAccess.js';

const router = Router();

// GET /api/dashboard/stats
router.get('/stats', authenticate, async (req: Request, res: Response) => {
  try {
    await syncOverdueMilestones();

    const isAdmin = req.user?.permissions.has('view_reports') || req.user?.permissions.has('manage_users');
    const userId = req.user!.id;

    // Get active cycle if configured
    const cycleResult = await query(
      "SELECT id, quarter, year FROM work_cycles WHERE status = 'active' LIMIT 1"
    );
    const activeCycle = cycleResult.rows[0];
    const cycleName = activeCycle
      ? `${activeCycle.quarter || ''} ${activeCycle.year || ''}`.trim() || null
      : null;

    // Delayed work count query: counts any active work with delayed latest progress or unapproved delayed milestone
    const delayedWorksSql = `
      SELECT COUNT(DISTINCT aw.id)::int as count FROM assigned_works aw
      WHERE aw.admin_status NOT IN ('completed', 'cancelled')
        AND (
          COALESCE(
            (SELECT status FROM progress_updates WHERE work_id = aw.id ORDER BY update_date DESC, created_at DESC LIMIT 1),
            'not_started'
          ) = 'delayed'
          OR EXISTS (
            SELECT 1 FROM work_milestones wm
            WHERE wm.work_id = aw.id
              AND wm.status = 'delayed'
              AND (wm.justification_status IS NULL OR wm.justification_status != 'approved')
          )
        )
    `;

    // User's own works progress for average completion
    const userWorksProgressResult = await query(
      `SELECT aw.id,
              COALESCE(
                (SELECT completion_percentage FROM progress_updates WHERE work_id = aw.id ORDER BY update_date DESC, created_at DESC LIMIT 1),
                0
              ) as completion_percentage
       FROM assigned_works aw
       WHERE aw.user_id = $1 AND aw.admin_status NOT IN ('completed', 'cancelled')`,
      [userId]
    );

    let myAvgCompletion = 0;
    if (userWorksProgressResult.rows.length > 0) {
      const totalPct = userWorksProgressResult.rows.reduce(
        (sum: number, r: any) => sum + Number(r.completion_percentage || 0),
        0
      );
      myAvgCompletion = Math.round(totalPct / userWorksProgressResult.rows.length);
    }

    if (isAdmin) {
      const [users, pendingPurchases, pendingLeaves, lowStock, teamWorks, repoDocs, facilities, inventory, delayedWorks] =
        await Promise.all([
          query('SELECT COUNT(*) FROM user_profiles'),
          query("SELECT COUNT(*) FROM purchase_requests WHERE status IN ('submitted', 'pending')"),
          query("SELECT COUNT(*) FROM leave_requests WHERE status IN ('pending', 'submitted')"),
          query('SELECT COUNT(*) FROM inventory_items WHERE quantity < 10'),
          query("SELECT COUNT(*) FROM assigned_works WHERE admin_status NOT IN ('completed', 'cancelled')"),
          query('SELECT COUNT(*) FROM repository_documents'),
          query('SELECT COUNT(*) FROM facilities'),
          query('SELECT COUNT(*) FROM inventory_items'),
          query(delayedWorksSql),
        ]);

      // Recent docs
      const recentDocs = await query(
        'SELECT * FROM repository_documents ORDER BY created_at DESC LIMIT 5'
      );

      res.json({
        totalUsers: parseInt(users.rows[0].count),
        pendingPurchases: parseInt(pendingPurchases.rows[0].count),
        pendingLeaves: parseInt(pendingLeaves.rows[0].count),
        lowStockItems: parseInt(lowStock.rows[0].count),
        teamWorkCount: parseInt(teamWorks.rows[0].count),
        delayedWorkCount: parseInt(delayedWorks.rows[0]?.count || 0),
        repositoryDocuments: parseInt(repoDocs.rows[0].count),
        facilitiesCount: parseInt(facilities.rows[0].count),
        inventoryCount: parseInt(inventory.rows[0].count),
        recentDocuments: recentDocs.rows,
        cycleName,
        myWorkCount: userWorksProgressResult.rows.length,
        myWorkCompletion: myAvgCompletion,
      });
    } else {
      const [myPurchases, myLeaves, inventory, myWorks, repoDocs, recentDocs, myDelayedWorks] = await Promise.all([
        query(
          "SELECT COUNT(*) FROM purchase_requests WHERE requested_by = $1 AND status IN ('submitted','pending','in_progress')",
          [userId]
        ),
        query(
          "SELECT COUNT(*) FROM leave_requests WHERE requested_by = $1 AND status IN ('pending', 'submitted')",
          [userId]
        ),
        query('SELECT COUNT(*) FROM inventory_items'),
        query(
          "SELECT COUNT(*) FROM assigned_works WHERE user_id = $1 AND admin_status NOT IN ('completed', 'cancelled')",
          [userId]
        ),
        query(
          `SELECT COUNT(*) FROM repository_documents
           WHERE (visibility = 'all_members'
                  OR uploaded_by = $1
                  OR $1 = ANY(shared_with_users))
             AND is_admin_only_category = false`,
          [userId]
        ),
        query(
          `SELECT * FROM repository_documents
           WHERE (visibility = 'all_members'
                  OR uploaded_by = $1
                  OR $1 = ANY(shared_with_users))
             AND is_admin_only_category = false
           ORDER BY created_at DESC LIMIT 5`,
          [userId]
        ),
        query(
          `SELECT COUNT(DISTINCT aw.id)::int as count FROM assigned_works aw
           WHERE aw.user_id = $1
             AND aw.admin_status NOT IN ('completed', 'cancelled')
             AND (
               COALESCE(
                 (SELECT status FROM progress_updates WHERE work_id = aw.id ORDER BY update_date DESC, created_at DESC LIMIT 1),
                 'not_started'
               ) = 'delayed'
               OR EXISTS (
                 SELECT 1 FROM work_milestones wm
                 WHERE wm.work_id = aw.id
                   AND wm.status = 'delayed'
                   AND (wm.justification_status IS NULL OR wm.justification_status != 'approved')
               )
             )`,
          [userId]
        ),
      ]);

      res.json({
        myPurchaseRequests: parseInt(myPurchases.rows[0].count),
        myLeaveRequests: parseInt(myLeaves.rows[0].count),
        inventoryCount: parseInt(inventory.rows[0].count),
        myWorkCount: parseInt(myWorks.rows[0].count),
        myWorkCompletion: myAvgCompletion,
        delayedWorkCount: parseInt(myDelayedWorks.rows[0]?.count || 0),
        repositoryDocuments: parseInt(repoDocs.rows[0].count),
        recentDocuments: recentDocs.rows,
        cycleName,
      });
    }
  } catch (err: any) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});


// ---------------------------------------------------------------------------
// GET /api/dashboard/overview?tz=Asia/Kolkata
// One payload per dashboard. Regular members get only their own records; the admin
// dashboard is shown to the same people as before (admin roles, view_reports or
// manage_users) and every admin section is gated by the permission its module uses.
// ---------------------------------------------------------------------------

const LOW_STOCK_BELOW = 10; // same threshold as /stats and the Inventory page
const TZ_RE = /^[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*$/;

// Latest progress per work item plus a single derived state, so every count uses one rule.
const WORK_ROWS_SQL = `
  SELECT aw.id, aw.issue_key, aw.work_title, aw.project_name, aw.user_id, aw.priority,
         aw.start_date::text AS start_date, aw.end_date::text AS end_date, aw.created_at, aw.updated_at,
         up.full_name AS user_name, up.department,
         COALESCE(lp.completion_percentage, 0)::int AS pct,
         lp.update_date::text AS last_update,
         CASE
           WHEN aw.admin_status IN ('completed', 'approved') OR lp.status = 'completed' THEN 'completed'
           WHEN lp.status = 'delayed' OR EXISTS (
             SELECT 1 FROM work_milestones wm WHERE wm.work_id = aw.id AND wm.status = 'delayed'
               AND (wm.justification_status IS NULL OR wm.justification_status != 'approved')) THEN 'delayed'
           ELSE COALESCE(lp.status, 'not_started')
         END AS state
  FROM assigned_works aw
  LEFT JOIN user_profiles up ON up.id = aw.user_id
  LEFT JOIN LATERAL (
    SELECT status, completion_percentage, update_date FROM progress_updates
    WHERE work_id = aw.id ORDER BY update_date DESC, created_at DESC LIMIT 1
  ) lp ON true`;

// Projects with work progress = completed work milestones / all work milestones of linked work items.
const PROJECT_ROWS_SQL = `
  SELECT p.id, p.project_title, p.tracker_id, p.project_code, p.status, p.rag_status,
         p.closing_date::text AS closing_date, p.last_weekly_update::text AS last_weekly_update, ${PROJECT_PROGRESS_COLUMNS}
  FROM projects p ${PROJECT_PROGRESS_JOINS}`;

// Viewer's local date and UTC offset, resolved by Node's ICU so aliases like Asia/Calcutta work
// even where the database lacks them. shortcut: uses today's offset for today/tomorrow; a DST
// change overnight would shift tomorrow's bookings by an hour, fine for the dashboard.
function viewerZone(tz: string): { today: string; offset: string } | null {
  try {
    const now = new Date();
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(now).map((p) => [p.type, p.value])
    );
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    const minutes = Math.round((local - now.getTime()) / 60000);
    return { today: `${parts.year}-${parts.month}-${parts.day}`, offset: `${minutes} minutes` };
  } catch {
    return null;
  }
}

type WorkRow = {
  id: string; issue_key: string; work_title: string; project_name: string; user_id: string; priority: string;
  start_date: string | null; end_date: string | null; created_at: string; updated_at: string;
  user_name: string; department: string | null; pct: number; last_update: string | null; state: string;
};

const done = (w: WorkRow) => w.state === 'completed';
const isOverdue = (w: WorkRow, today: string) => !done(w) && !!w.end_date && w.end_date < today;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Health label used on both dashboards: closing date passed > planning > RAG.
function projectHealth(p: any, today: string): string {
  const closed = ['Completed', 'Archived'].includes(p.status);
  if (closed) return 'Completed';
  if (p.closing_date && p.closing_date < today) return 'Overdue';
  if (p.status === 'On Hold') return 'On Hold';
  if (p.status === 'Planning') return 'Planning';
  if (p.rag_status === 'Red' || p.rag_status === 'Amber') return 'At Risk';
  return 'On Track';
}
const HEALTH_ORDER = ['Overdue', 'At Risk', 'On Hold', 'Planning', 'On Track', 'Completed'];

function shapeProject(p: any, today: string) {
  return {
    id: p.id, title: p.project_title, code: p.project_code || p.tracker_id,
    status: p.status, rag: p.rag_status, health: projectHealth(p, today),
    closing_date: p.closing_date, work_items: p.work_items || 0, progress: ratio(p.work_milestones_done, p.work_milestones),
  };
}

router.get('/overview', authenticate, async (req: Request, res: Response) => {
  try {
    await syncOverdueMilestones();
    const u = req.user!;
    const isAdminRole = u.user_role === 'admin' || u.user_role === 'super_admin';
    const can = (perm: string) => isAdminRole || u.permissions.has(perm);
    const scope = isAdminRole || u.permissions.has('view_reports') || u.permissions.has('manage_users') ? 'admin' : 'user';

    const tzParam = String(req.query.tz || 'UTC');
    const zone = TZ_RE.test(tzParam) ? viewerZone(tzParam) : null;
    if (!zone) return res.status(400).json({ error: 'Unknown time zone' });
    const { today, offset } = zone;

    if (scope === 'user') return res.json(await userOverview(u, today, offset));
    return res.json(await adminOverview(u, can, today));
  } catch (err: any) {
    console.error('Dashboard overview error:', err);
    res.status(500).json({ error: 'Failed to load dashboard' });
  }
});

async function userOverview(u: NonNullable<Request['user']>, today: string, offset: string) {
  const me = u.id;
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);

  const [worksRes, bookingsRes, milestonesRes, leaveRes, purchasesRes, returnsRes, projectsRes, activityRes] = await Promise.all([
    query(`${WORK_ROWS_SQL} WHERE aw.user_id = $1 ORDER BY aw.end_date NULLS LAST`, [me]),
    // Facility and equipment bookings for today and tomorrow, in the viewer's time zone.
    query(
      `SELECT * FROM (
         SELECT 'facility' AS kind, fb.id, fb.title, f.name AS place, f.location,
                fb.start_time, fb.end_time, fb.status, ((fb.start_time AT TIME ZONE 'UTC') + $2::interval)::date::text AS day
         FROM facility_bookings fb JOIN facilities f ON f.id = fb.facility_id
         WHERE fb.user_id = $1 AND fb.status <> 'cancelled'
         UNION ALL
         SELECT 'equipment', eb.id, eb.title, i.item_name, i.location,
                eb.start_time, eb.end_time, eb.status, ((eb.start_time AT TIME ZONE 'UTC') + $2::interval)::date::text
         FROM equipment_bookings eb JOIN inventory_items i ON i.id = eb.inventory_item_id
         WHERE eb.user_id = $1 AND eb.status <> 'cancelled'
       ) b WHERE b.day IN ($3, $4) ORDER BY b.start_time`,
      [me, offset, today, tomorrow]
    ),
    query(
      `SELECT wm.id, wm.title, wm.target_date::text AS target_date, aw.id AS work_id, aw.issue_key, aw.work_title
       FROM work_milestones wm JOIN assigned_works aw ON aw.id = wm.work_id
       WHERE aw.user_id = $1 AND wm.status IN ('pending', 'in_progress') AND wm.target_date IN ($2::date, $3::date)
       ORDER BY wm.target_date`,
      [me, today, tomorrow]
    ),
    query(
      `SELECT id, leave_type, from_date::text AS from_date, to_date::text AS to_date FROM leave_requests
       WHERE requested_by = $1 AND status = 'approved' AND $2::date BETWEEN from_date AND to_date LIMIT 1`,
      [me, today]
    ),
    query(
      `SELECT id, item_name, status, created_at, updated_at FROM purchase_requests
       WHERE requested_by = $1 AND status IN ('draft', 'submitted') ORDER BY updated_at DESC LIMIT 5`,
      [me]
    ),
    query(
      `SELECT ir.id, i.item_name, ir.expected_return_date::text AS due FROM inventory_requests ir
       JOIN inventory_items i ON i.id = ir.inventory_item_id
       WHERE ir.requested_by = $1 AND ir.status IN ('issued', 'overdue') AND ir.expected_return_date IS NOT NULL
         AND ir.expected_return_date <= $2::date + 3
       ORDER BY ir.expected_return_date LIMIT 5`,
      [me, today]
    ),
    query(
      `${PROJECT_ROWS_SQL} JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1 AND pm.can_view`,
      [me]
    ),
    // Things that happened around this member: their projects, documents they can see,
    // decisions on their requests and comments on their work.
    query(
      `SELECT * FROM (
         SELECT 'project_update' AS kind, pa.created_at AS at, p.project_title AS subject, pa.message AS detail,
                pa.author_name AS actor, '/my-projects' AS link
         FROM project_achievements pa JOIN projects p ON p.id = pa.project_id
         JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1 AND pm.can_view
         UNION ALL
         SELECT 'document', d.created_at, COALESCE(d.title, d.filename), d.category, up.full_name, '/repository'
         FROM repository_documents d LEFT JOIN user_profiles up ON up.id = d.uploaded_by
         WHERE (d.visibility = 'all_members' OR d.uploaded_by = $1 OR $1 = ANY(d.shared_with_users))
           AND d.is_admin_only_category = false
         UNION ALL
         SELECT 'inventory_' || ir.status, COALESCE(ir.issue_date, ir.approved_at, ir.updated_at), i.item_name,
                ir.quantity || ' unit(s)', ap.full_name, '/inventory'
         FROM inventory_requests ir JOIN inventory_items i ON i.id = ir.inventory_item_id
         LEFT JOIN user_profiles ap ON ap.id = COALESCE(ir.issued_by, ir.approved_by)
         WHERE ir.requested_by = $1 AND ir.status IN ('approved', 'issued', 'rejected', 'returned')
         UNION ALL
         SELECT 'purchase_' || pr.status, COALESCE(pr.approved_at, pr.updated_at), pr.item_name, NULL, ap.full_name, '/purchases'
         FROM purchase_requests pr LEFT JOIN user_profiles ap ON ap.id = pr.approved_by
         WHERE pr.requested_by = $1 AND pr.status IN ('approved', 'rejected', 'ordered', 'received', 'added_to_inventory')
         UNION ALL
         SELECT 'leave_' || lr.status, COALESCE(lr.approved_at, lr.updated_at), INITCAP(REPLACE(lr.leave_type, '_', ' ')) || ' leave',
                lr.from_date::text || ' to ' || lr.to_date::text, ap.full_name, '/leaves'
         FROM leave_requests lr LEFT JOIN user_profiles ap ON ap.id = lr.approved_by
         WHERE lr.requested_by = $1 AND lr.status IN ('approved', 'rejected')
         UNION ALL
         SELECT 'comment', ac.created_at, aw.work_title, ac.comment, cp.full_name, '/work-overview?workId=' || aw.id
         FROM admin_comments ac JOIN assigned_works aw ON aw.id = ac.work_id
         LEFT JOIN user_profiles cp ON cp.id = ac.commented_by
         WHERE aw.user_id = $1 AND ac.commented_by <> $1
       ) a WHERE a.at IS NOT NULL ORDER BY a.at DESC LIMIT 8`,
      [me]
    ),
  ]);

  const works = worksRes.rows as WorkRow[];
  const weekAgo = new Date(Date.parse(today) - 7 * 86400000).toISOString().slice(0, 10);
  const active = works.filter((w) => !done(w));

  // Today / tomorrow agenda.
  const schedule = [
    ...bookingsRes.rows.map((b: any) => ({
      kind: b.kind, day: b.day, start: b.start_time, end: b.end_time, title: b.title || b.place,
      place: [b.place, b.location].filter(Boolean).join(' · '), status: b.status, link: '/facilities',
    })),
    ...milestonesRes.rows.map((m: any) => ({
      kind: 'milestone', day: m.target_date, start: null, end: null, title: m.title,
      place: `${m.issue_key} · ${m.work_title}`, status: 'due', link: `/work-overview?workId=${m.work_id}`,
    })),
    ...active.filter((w) => w.end_date === today || w.end_date === tomorrow).map((w) => ({
      kind: 'work_due', day: w.end_date, start: null, end: null, title: w.work_title,
      place: `${w.issue_key} · ${w.project_name}`, status: 'due', link: `/work-overview?workId=${w.id}`,
    })),
  ];

  // Needs your attention, most urgent first.
  const attention: any[] = [];
  for (const w of active.filter((w) => isOverdue(w, today))) {
    attention.push({ kind: 'work_overdue', severity: 'high', title: 'Work item overdue', subject: w.work_title,
      detail: `${w.issue_key} · due ${w.end_date} (${daysBetween(w.end_date!, today)} days ago)`, action: 'Open', link: `/work-overview?workId=${w.id}` });
  }
  for (const w of active.filter((w) => w.state === 'delayed' && !isOverdue(w, today))) {
    attention.push({ kind: 'work_delayed', severity: 'high', title: 'Delayed milestone needs a justification', subject: w.work_title,
      detail: w.issue_key, action: 'Justify', link: `/work-overview?workId=${w.id}` });
  }
  for (const w of active) {
    const since = w.last_update || w.start_date;
    if (since && since <= weekAgo) {
      attention.push({ kind: 'update_overdue', severity: 'medium', title: 'Progress update overdue', subject: w.work_title,
        detail: w.last_update ? `Last update ${w.last_update}` : 'No update yet', action: 'Update now', link: `/work-overview?workId=${w.id}` });
    }
  }
  for (const r of returnsRes.rows as any[]) {
    const late = r.due < today;
    attention.push({ kind: 'return_due', severity: late ? 'high' : 'medium', title: late ? 'Equipment return overdue' : 'Equipment return due soon',
      subject: r.item_name, detail: `Return by ${r.due}`, action: 'View', link: '/inventory' });
  }
  for (const p of purchasesRes.rows as any[]) {
    attention.push(p.status === 'draft'
      ? { kind: 'purchase_draft', severity: 'medium', title: 'Purchase request not submitted', subject: p.item_name, detail: 'Saved as draft', action: 'Submit', link: '/purchases' }
      : { kind: 'purchase_pending', severity: 'low', title: 'Purchase request pending', subject: p.item_name, detail: `Submitted ${String(p.updated_at).slice(0, 10)}`, action: 'View', link: '/purchases' });
  }

  return {
    scope: 'user',
    today,
    on_leave: leaveRes.rows[0] || null,
    schedule,
    work: {
      total: works.length,
      active: active.length,
      due_today: active.filter((w) => w.end_date === today).length,
      overdue: active.filter((w) => isOverdue(w, today)).length,
      completed_this_week: works.filter((w) => done(w) && (w.last_update || String(w.updated_at).slice(0, 10)) >= weekAgo).length,
      avg_progress: works.length ? Math.round(works.reduce((s, w) => s + (done(w) ? 100 : w.pct), 0) / works.length) : null,
      next_up: active.filter((w) => w.end_date).slice(0, 3).map((w) => ({ id: w.id, issue_key: w.issue_key, title: w.work_title, end_date: w.end_date, pct: w.pct, state: w.state })),
    },
    attention: attention.slice(0, 6),
    attention_total: attention.length,
    activity: activityRes.rows,
    projects: (projectsRes.rows as any[]).map((p) => shapeProject(p, today))
      .sort((a, b) => HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health)),
  };
}

async function adminOverview(u: NonNullable<Request['user']>, can: (p: string) => boolean, today: string) {
  const isAdminRole = u.user_role === 'admin' || u.user_role === 'super_admin';
  const canPurchases = can('approve_procurement') || can('manage_procurement');
  const canLeaves = can('approve_leaves');
  const canInventoryRequests = isAdminRole || u.user_role === 'lab_manager' || u.permissions.has('manage_inventory_requests');
  const canMilestones = can('manage_work_cycles');
  const canWork = can('manage_work_cycles');
  const canProjects = can('view_projects');
  const canInventory = can('view_inventory');
  const canFacilities = can('view_facilities');
  const canUsers = can('manage_users');
  const empty = { rows: [] as any[] };
  const skip = Promise.resolve(empty);

  const [members, purchases, leaves, invReqs, milestoneReqs, works, projects, lowStock, returns, maintenance, bookings, activity] = await Promise.all([
    query(`SELECT COUNT(*) FILTER (WHERE COALESCE(is_active, true))::int AS active,
                  COUNT(*) FILTER (WHERE COALESCE(is_active, true) AND created_at >= date_trunc('month', $1::date))::int AS new_this_month
           FROM user_profiles WHERE user_role <> 'super_admin'`, [today]),
    canPurchases ? query(
      `SELECT pr.id, pr.item_name AS subject, up.full_name AS requester, pr.created_at AS submitted_at, pr.status,
              pr.total_cost, pr.currency, pr.urgency
       FROM purchase_requests pr LEFT JOIN user_profiles up ON up.id = pr.requested_by
       WHERE pr.status = 'submitted' ORDER BY pr.created_at`) : skip,
    canLeaves ? query(
      `SELECT lr.id, INITCAP(REPLACE(lr.leave_type, '_', ' ')) || ' leave' AS subject, up.full_name AS requester,
              lr.created_at AS submitted_at, lr.status, lr.from_date::text AS from_date, lr.to_date::text AS to_date
       FROM leave_requests lr LEFT JOIN user_profiles up ON up.id = lr.requested_by
       WHERE lr.status = 'pending' ORDER BY lr.from_date`) : skip,
    canInventoryRequests ? query(
      `SELECT ir.id, i.item_name AS subject, up.full_name AS requester, ir.created_at AS submitted_at, ir.status, ir.quantity
       FROM inventory_requests ir JOIN inventory_items i ON i.id = ir.inventory_item_id
       LEFT JOIN user_profiles up ON up.id = ir.requested_by
       WHERE ir.status = 'pending' ORDER BY ir.created_at`) : skip,
    canMilestones ? query(
      `SELECT mcr.id, aw.id AS work_id, aw.issue_key || ' · ' || aw.work_title AS subject, up.full_name AS requester,
              mcr.created_at AS submitted_at, mcr.status
       FROM milestone_change_requests mcr JOIN assigned_works aw ON aw.id = mcr.work_id
       LEFT JOIN user_profiles up ON up.id = aw.user_id
       WHERE mcr.status = 'pending' ORDER BY mcr.created_at`) : skip,
    canWork ? query(WORK_ROWS_SQL) : skip,
    canProjects ? query(PROJECT_ROWS_SQL) : skip,
    canInventory ? query(
      `SELECT id, item_name, quantity, location FROM inventory_items
       WHERE quantity < $1 ORDER BY quantity, item_name`, [LOW_STOCK_BELOW]) : skip,
    canInventory ? query(
      `SELECT ir.id, i.item_name, up.full_name AS borrower, ir.expected_return_date::text AS due
       FROM inventory_requests ir JOIN inventory_items i ON i.id = ir.inventory_item_id
       LEFT JOIN user_profiles up ON up.id = ir.requested_by
       WHERE ir.status IN ('issued', 'overdue') AND ir.expected_return_date IS NOT NULL AND ir.expected_return_date <= $1::date + 7
       ORDER BY ir.expected_return_date`, [today]) : skip,
    canFacilities ? query(
      `SELECT id, name, next_maintenance_date::text AS due FROM facilities
       WHERE next_maintenance_date IS NOT NULL AND next_maintenance_date <= $1::date + 30
       ORDER BY next_maintenance_date`, [today]) : skip,
    canFacilities ? query(
      `SELECT COUNT(*)::int AS count FROM facility_bookings
       WHERE status = 'confirmed' AND start_time >= $1::date AND start_time < $1::date + 7`, [today]) : skip,
    query(
      `SELECT * FROM (
         ${canProjects ? `SELECT 'project_update' AS kind, pa.created_at AS at, p.project_title AS subject, pa.message AS detail, pa.author_name AS actor, '/projects' AS link
           FROM project_achievements pa JOIN projects p ON p.id = pa.project_id UNION ALL` : ''}
         ${canUsers ? `SELECT 'new_member', created_at, full_name, COALESCE(designation, department), NULL, '/admin/users'
           FROM user_profiles WHERE user_role <> 'super_admin' UNION ALL` : ''}
         ${canInventoryRequests ? `SELECT 'inventory_' || ir.status, COALESCE(ir.issue_date, ir.approved_at, ir.created_at), i.item_name, ir.quantity || ' unit(s)', up.full_name, '/inventory'
           FROM inventory_requests ir JOIN inventory_items i ON i.id = ir.inventory_item_id LEFT JOIN user_profiles up ON up.id = ir.requested_by UNION ALL` : ''}
         ${canPurchases ? `SELECT 'purchase_' || pr.status, COALESCE(pr.approved_at, pr.updated_at), pr.item_name, NULL, up.full_name, '/admin/procurement'
           FROM purchase_requests pr LEFT JOIN user_profiles up ON up.id = pr.requested_by WHERE pr.status <> 'draft' UNION ALL` : ''}
         ${canLeaves ? `SELECT 'leave_' || lr.status, COALESCE(lr.approved_at, lr.created_at), up.full_name, lr.from_date::text || ' to ' || lr.to_date::text, up.full_name, '/admin/leaves'
           FROM leave_requests lr LEFT JOIN user_profiles up ON up.id = lr.requested_by UNION ALL` : ''}
         ${canWork ? `SELECT 'work_created', aw.created_at, aw.work_title, aw.issue_key, up.full_name, '/admin/work-overview?workId=' || aw.id
           FROM assigned_works aw LEFT JOIN user_profiles up ON up.id = aw.user_id UNION ALL` : ''}
         SELECT 'document', d.created_at, COALESCE(d.title, d.filename), d.category, up.full_name, '/admin/repository'
         FROM repository_documents d LEFT JOIN user_profiles up ON up.id = d.uploaded_by
       ) a WHERE a.at IS NOT NULL ORDER BY a.at DESC LIMIT 8`),
  ]);

  const workRows = works.rows as WorkRow[];
  const activeWorks = workRows.filter((w) => !done(w));
  const delayed = activeWorks.filter((w) => w.state === 'delayed' || isOverdue(w, today)).length;
  const overdueReturns = returns.rows.filter((r: any) => r.due < today);
  const weekAgoTs = Date.parse(today) - 7 * 86400000;

  const approvals: Record<string, { count: number; items: any[] }> = {};
  const addApprovals = (key: string, ok: boolean, rows: any[], link: (r: any) => string) => {
    if (ok) approvals[key] = { count: rows.length, items: rows.slice(0, 6).map((r) => ({ ...r, link: link(r) })) };
  };
  addApprovals('purchases', canPurchases, purchases.rows, () => '/admin/procurement');
  addApprovals('leaves', canLeaves, leaves.rows, () => '/admin/leaves');
  addApprovals('inventory', canInventoryRequests, invReqs.rows, () => '/inventory');
  addApprovals('milestones', canMilestones, milestoneReqs.rows, (r) => `/admin/work-overview?workId=${r.work_id}`);
  const pendingTotal = Object.values(approvals).reduce((s, a) => s + a.count, 0);

  // Team workload: members with active work, most overdue first.
  const byMember = new Map<string, { id: string; name: string; department: string | null; total: number; overdue: number; pctSum: number }>();
  for (const w of workRows) {
    if (!w.user_id) continue;
    const m = byMember.get(w.user_id) || { id: w.user_id, name: w.user_name || 'Member', department: w.department, total: 0, overdue: 0, pctSum: 0 };
    m.total += 1;
    m.pctSum += done(w) ? 100 : w.pct;
    if (isOverdue(w, today)) m.overdue += 1;
    byMember.set(w.user_id, m);
  }
  const workload = [...byMember.values()]
    .map(({ pctSum, ...m }) => ({ ...m, progress: Math.round(pctSum / m.total) }))
    .sort((a, b) => b.overdue - a.overdue || b.total - a.total || a.name.localeCompare(b.name));

  return {
    scope: 'admin',
    today,
    stats: {
      members: { active: members.rows[0].active, new_this_month: members.rows[0].new_this_month, visible: true },
      work: canWork ? { active: activeWorks.length, new_this_week: workRows.filter((w) => Date.parse(w.created_at) >= weekAgoTs).length } : null,
      approvals: { total: pendingTotal, by_type: Object.fromEntries(Object.entries(approvals).map(([k, v]) => [k, v.count])) },
      alerts: {
        total: (canInventory ? lowStock.rows.length + overdueReturns.length : 0) + (canWork ? delayed : 0),
        low_stock: canInventory ? lowStock.rows.length : null,
        overdue_returns: canInventory ? overdueReturns.length : null,
        delayed_work: canWork ? delayed : null,
      },
    },
    approvals,
    projects: canProjects
      ? (projects.rows as any[]).map((p) => shapeProject(p, today))
          .filter((p) => p.health !== 'Completed')
          .sort((a, b) => HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health))
      : null,
    resources: {
      low_stock: canInventory ? { count: lowStock.rows.length, items: lowStock.rows.slice(0, 3) } : null,
      // Borrower names only for people who manage inventory requests.
      returns: canInventory ? { overdue: overdueReturns.length, due_soon: returns.rows.length - overdueReturns.length,
        items: returns.rows.slice(0, 3).map((r: any) => ({ ...r, borrower: canInventoryRequests ? r.borrower : null })) } : null,
      maintenance: canFacilities ? { count: maintenance.rows.length, items: maintenance.rows.slice(0, 3) } : null,
      bookings_this_week: canFacilities ? bookings.rows[0]?.count ?? 0 : null,
    },
    workload: canWork ? workload.slice(0, 8) : null,
    workload_total: canWork ? workload.length : 0,
    activity: activity.rows,
  };
}

export default router;
