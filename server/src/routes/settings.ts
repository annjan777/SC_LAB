import { Router, Request, Response } from 'express';
import { query } from '../config/database.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { isSuperAdminName, viewerIsSuperAdmin } from '../utils/superAdminMask.js';

const router = Router();

// Read-only. Roles and permissions are changed only through /api/admin/roles and
// /api/admin/users/:id/permissions, which enforce the super-admin, self-change, last-admin and audit rules.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- ROLES ---
router.get('/roles', authenticate, requirePermission('manage_roles', 'manage_settings'), async (req: Request, res: Response) => {
  try {
    const result = await query('SELECT * FROM roles ORDER BY created_at');
    res.json(result.rows.filter((r: any) => viewerIsSuperAdmin(req) || !isSuperAdminName(r.name)));
  } catch (err: any) { console.error(err); res.status(500).json({ error: 'Internal Server Error' }); }
});

// --- PERMISSIONS ---
router.get('/permissions', authenticate, requirePermission('manage_roles', 'manage_settings'), async (_req: Request, res: Response) => {
  try {
    const result = await query('SELECT * FROM permissions ORDER BY category, display_name');
    res.json(result.rows);
  } catch (err: any) { console.error(err); res.status(500).json({ error: 'Internal Server Error' }); }
});

// --- ROLE PERMISSIONS ---
router.get('/role-permissions/:roleId', authenticate, requirePermission('manage_roles', 'manage_settings'), async (req: Request, res: Response) => {
  try {
    if (!UUID_RE.test(req.params.roleId)) return res.status(400).json({ error: 'Invalid role id' });
    const result = await query(
      `SELECT rp.*, p.name, p.display_name, p.category
       FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = $1`,
      [req.params.roleId]
    );
    res.json(result.rows);
  } catch (err: any) { console.error(err); res.status(500).json({ error: 'Internal Server Error' }); }
});

// --- USER PERMISSIONS (direct grants) ---
router.get('/user-permissions/:userId', authenticate, requirePermission('manage_roles', 'manage_settings'), async (req: Request, res: Response) => {
  try {
    if (!UUID_RE.test(req.params.userId)) return res.status(400).json({ error: 'Invalid user id' });
    const result = await query(
      `SELECT up.*, p.name, p.display_name, p.category
       FROM user_permissions up JOIN permissions p ON p.id = up.permission_id
       WHERE up.user_id = $1`,
      [req.params.userId]
    );
    res.json(result.rows);
  } catch (err: any) { console.error(err); res.status(500).json({ error: 'Internal Server Error' }); }
});

export default router;
