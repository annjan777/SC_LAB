import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { query } from '../config/database.js';
import { authenticate, AuthUser } from '../middleware/auth.js';
import { logAuditEvent } from '../services/auditLogger.js';

// Files live under uploads/, which createBackupArchive() backs up whole.
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
const FILES_DIR = path.join(UPLOAD_DIR, 'purchase-request-files');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_UPLOAD = 10;

// Extension -> mime types browsers send for it. Both must match.
export const ALLOWED_TYPES: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.jpg': ['image/jpeg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/pjpeg'],
  '.png': ['image/png'],
};
const TYPE_ERROR = 'Only PDF, Word (.doc, .docx), Excel (.xls, .xlsx), JPG and PNG files can be added';

export function isAllowedFile(originalName: string, mimeType: string): boolean {
  const ext = path.extname(originalName || '').toLowerCase();
  return !!ALLOWED_TYPES[ext]?.includes(String(mimeType).toLowerCase());
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(FILES_DIR, { recursive: true });
      cb(null, FILES_DIR);
    },
    // Stored name is random; only the (already checked) extension comes from the user.
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES_PER_UPLOAD },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedFile(file.originalname, file.mimetype)) {
      return cb(Object.assign(new Error(`"${path.basename(file.originalname)}" was not added. ${TYPE_ERROR}.`), { statusCode: 400 }));
    }
    cb(null, true);
  },
});

function isProcurementAdmin(user: AuthUser): boolean {
  return user.user_role === 'admin' || user.user_role === 'super_admin' || user.permissions.has('manage_procurement');
}

function canSeeRequest(user: AuthUser, pr: { requested_by: string }): boolean {
  return pr.requested_by === user.id || isProcurementAdmin(user) || user.permissions.has('view_procurement');
}

/** Loads the purchase request and checks the caller may see it. Unknown and forbidden both answer 404. */
async function loadVisibleRequest(requestId: string, user: AuthUser) {
  if (!UUID_RE.test(requestId)) return null;
  const r = await query('SELECT id, requested_by FROM purchase_requests WHERE id = $1', [requestId]);
  const pr = r.rows[0];
  return pr && canSeeRequest(user, pr) ? pr : null;
}

/** Loads a file row plus its request's owner, only when the caller may see that request. */
async function loadVisibleFile(fileId: string, user: AuthUser) {
  if (!UUID_RE.test(fileId)) return null;
  const r = await query(
    `SELECT f.*, pr.requested_by FROM purchase_request_files f
     JOIN purchase_requests pr ON pr.id = f.purchase_request_id WHERE f.id = $1`,
    [fileId]
  );
  const f = r.rows[0];
  return f && canSeeRequest(user, f) ? f : null;
}

function resolveStoredPath(stored: string): string | null {
  const full = path.resolve(UPLOAD_DIR, stored);
  return full.startsWith(FILES_DIR + path.sep) ? full : null;
}

function toResponse(f: any, user: AuthUser) {
  return {
    id: f.id,
    purchase_request_id: f.purchase_request_id,
    original_name: f.original_name,
    mime_type: f.mime_type,
    size_bytes: Number(f.size_bytes),
    uploaded_by: f.uploaded_by,
    uploader_name: f.uploader_name ?? null,
    created_at: f.created_at,
    can_delete: f.uploaded_by === user.id || isProcurementAdmin(user),
  };
}

const router = Router();
const NOT_FOUND = { error: 'Purchase request not found' };

// GET /api/purchase-request-files/request/:requestId — files of one request
router.get('/request/:requestId', authenticate, async (req: Request, res: Response) => {
  try {
    const pr = await loadVisibleRequest(req.params.requestId, req.user!);
    if (!pr) return res.status(404).json(NOT_FOUND);
    const r = await query(
      `SELECT f.*, up.full_name AS uploader_name FROM purchase_request_files f
       LEFT JOIN user_profiles up ON up.id = f.uploaded_by
       WHERE f.purchase_request_id = $1 ORDER BY f.created_at, f.original_name`,
      [pr.id]
    );
    res.json(r.rows.map((f) => toResponse(f, req.user!)));
  } catch (err) {
    console.error('[purchase-request-files]', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/purchase-request-files/request/:requestId — add one or more files (field "files"), at any status
router.post(
  '/request/:requestId',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Check access before multer writes anything to disk.
      const pr = await loadVisibleRequest(req.params.requestId, req.user!);
      if (!pr) return res.status(404).json(NOT_FOUND);
      if (pr.requested_by !== req.user!.id && !isProcurementAdmin(req.user!)) {
        return res.status(403).json({ error: 'Only the requester or an admin can add files to this request' });
      }
      upload.array('files', MAX_FILES_PER_UPLOAD)(req, res, (err: any) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
          const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or smaller'
            : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `Add at most ${MAX_FILES_PER_UPLOAD} files at a time`
            : err.message;
          return res.status(400).json({ error: msg });
        }
        res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Upload failed' });
      });
    } catch (err) {
      console.error('[purchase-request-files]', err);
      res.status(500).json({ error: 'Internal Server Error' });
    }
  },
  async (req: Request, res: Response) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) return res.status(400).json({ error: 'Choose at least one file to add' });
    try {
      const cols: string[] = [];
      const params: any[] = [];
      for (const f of files) {
        const p = params.length;
        cols.push(`($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6})`);
        params.push(req.params.requestId, path.basename(f.originalname).slice(0, 255),
          path.relative(UPLOAD_DIR, f.path), f.mimetype.toLowerCase(), f.size, req.user!.id);
      }
      const r = await query(
        `INSERT INTO purchase_request_files (purchase_request_id, original_name, stored_path, mime_type, size_bytes, uploaded_by)
         VALUES ${cols.join(', ')} RETURNING *`,
        params
      );
      await logAuditEvent({
        userId: req.user!.id, action: 'CREATE', entityType: 'purchase_request_files', entityId: req.params.requestId,
        newValue: { files: files.map((f) => f.originalname) },
      }).catch(() => {});
      res.status(201).json(r.rows.map((f) => toResponse(f, req.user!)));
    } catch (err) {
      // Nothing was recorded, so don't leave the files behind.
      for (const f of files) fs.promises.unlink(f.path).catch(() => {});
      console.error('[purchase-request-files]', err);
      res.status(500).json({ error: 'Internal Server Error' });
    }
  }
);

// GET /api/purchase-request-files/download/:fileId[?inline=1] — inline is used for image/PDF preview
router.get('/download/:fileId', authenticate, async (req: Request, res: Response) => {
  try {
    const f = await loadVisibleFile(req.params.fileId, req.user!);
    if (!f) return res.status(404).json({ error: 'File not found' });
    const full = resolveStoredPath(f.stored_path);
    if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
    res.attachment(f.original_name);
    if (req.query.inline === '1') {
      res.setHeader('Content-Disposition', String(res.getHeader('Content-Disposition')).replace(/^attachment/, 'inline'));
    }
    res.setHeader('Content-Type', f.mime_type);
    res.sendFile(full);
  } catch (err) {
    console.error('[purchase-request-files]', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// DELETE /api/purchase-request-files/:fileId — by whoever added it, or an admin
router.delete('/:fileId', authenticate, async (req: Request, res: Response) => {
  try {
    const f = await loadVisibleFile(req.params.fileId, req.user!);
    if (!f) return res.status(404).json({ error: 'File not found' });
    if (f.uploaded_by !== req.user!.id && !isProcurementAdmin(req.user!)) {
      return res.status(403).json({ error: 'Only the person who added this file or an admin can remove it' });
    }
    await query('DELETE FROM purchase_request_files WHERE id = $1', [f.id]);
    const full = resolveStoredPath(f.stored_path);
    if (full) await fs.promises.unlink(full).catch(() => {});
    await logAuditEvent({
      userId: req.user!.id, action: 'DELETE', entityType: 'purchase_request_files', entityId: f.id,
      oldValue: { purchase_request_id: f.purchase_request_id, file: f.original_name },
    }).catch(() => {});
    res.json({ message: 'File removed' });
  } catch (err) {
    console.error('[purchase-request-files]', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/** Paths of a request's files, read before the request is deleted (its rows go by ON DELETE CASCADE). */
export async function requestFilePaths(requestId: string): Promise<string[]> {
  const r = await query('SELECT stored_path FROM purchase_request_files WHERE purchase_request_id = $1', [requestId]);
  return r.rows.map((row: any) => resolveStoredPath(row.stored_path)).filter((p: string | null): p is string => !!p);
}

export default router;
