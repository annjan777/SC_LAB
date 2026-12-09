import { Request, Response, NextFunction } from 'express';

// The lab decided the super admin tier is invisible to everyone else: other viewers see such accounts as "admin".
// This only rewrites what is sent to the browser; RBAC and route logic always read the real role from the DB.

const BOOTSTRAP_SUPER_ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const SUPER_ADMIN_RE = /^super[\s_-]?admin$/i;

export function isSuperAdminName(name: unknown): boolean {
  return typeof name === 'string' && SUPER_ADMIN_RE.test(name.trim());
}

export function viewerIsSuperAdmin(req: Request): boolean {
  return isSuperAdminName(req.user?.user_role) || req.user?.id === BOOTSTRAP_SUPER_ADMIN_ID;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Returns `value` with every super-admin string under a key containing "role" (user_role, uploader_role,
 * role_name, ...) replaced by "admin". Copies only the objects it changes, so cached rows are never mutated.
 */
export function maskSuperAdminRoles<T>(value: T): T {
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    value.forEach((item, i) => {
      const masked = maskSuperAdminRoles(item);
      if (masked !== item) (out ??= value.slice())[i] = masked;
    });
    return (out ?? value) as T;
  }
  if (!isPlainObject(value)) return value;
  let out: Record<string, unknown> | null = null;
  for (const key of Object.keys(value)) {
    const v = value[key];
    const roleKey = /role/i.test(key);
    const masked = roleKey && isSuperAdminName(v) ? 'admin'
      : roleKey && Array.isArray(v) && v.some(isSuperAdminName) ? v.map((x) => (isSuperAdminName(x) ? 'admin' : x))
      : maskSuperAdminRoles(v);
    if (masked !== v) (out ??= { ...value })[key] = masked;
  }
  return (out ?? value) as T;
}

/** Mounted on /api after optionalAuthenticate: masks every JSON response for signed-in non-super-admin viewers. */
export function maskSuperAdminForViewer(req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  // Decided at send time, so routes that authenticate later are covered too. Guests get nothing to mask
  // except their own login response, which must keep the real role.
  res.json = ((body: unknown) => json(req.user && !viewerIsSuperAdmin(req) ? maskSuperAdminRoles(body) : body)) as Response['json'];
  next();
}
