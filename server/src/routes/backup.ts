import { Router, Request, Response } from 'express';
import multer from 'multer';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { authenticate } from '../middleware/auth.js';
import { createBackupArchive, restoreFromBackup, saveBackupToDisk } from '../services/backupService.js';
import { logAuditEvent } from '../services/auditLogger.js';

const router = Router();

/** Bootstrap super admin seeded by initAdmin — stored with user_role 'admin'. */
const BOOTSTRAP_SUPER_ADMIN_ID = '00000000-0000-0000-0000-000000000001';

// The RBAC gateway lets every ADMIN reach /api/admin/backup/**; this is the authoritative check.
function requireSuperAdmin(req: Request, res: Response): boolean {
  if (req.user!.user_role !== 'super_admin' && req.user!.id !== BOOTSTRAP_SUPER_ADMIN_ID) {
    res.status(403).json({ error: 'Only Super Admin can export or import portal data' });
    return false;
  }
  return true;
}

// GET /api/admin/backup/export — streams a zip of the database + uploaded files
router.get('/export', authenticate, async (req: Request, res: Response) => {
  if (!requireSuperAdmin(req, res)) return;

  try {
    const filename = `sclab-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const archive = createBackupArchive();
    archive.on('error', (err: Error) => {
      console.error('Backup export failed:', err);
      if (!res.headersSent) res.status(500).json({ error: 'Export failed' });
      else res.destroy();
    });
    archive.pipe(res);

    await logAuditEvent({
      userId: req.user!.id,
      action: 'EXPORT',
      entityType: 'full_backup',
      remarks: 'Full data export (database + uploaded files)',
    });
  } catch (err: any) {
    console.error('Backup export failed:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Export failed' });
  }
});

// Prepared exports: the zip is built on the server first, then the browser downloads it as a
// plain file (Content-Length + Range), so a dropped connection can resume instead of failing.
const EXPORT_PREFIX = 'export';
const DOWNLOAD_TTL_MS = 30 * 60 * 1000;
// shortcut: in-memory, so links die on a server restart (stale files are swept on the next prepare).
const preparedDownloads = new Map<string, { file: string; filename: string; expires: number }>();

function dropPrepared(token: string) {
  const d = preparedDownloads.get(token);
  if (!d) return;
  preparedDownloads.delete(token);
  fs.unlink(d.file, () => {});
}

function sweepStaleExports(dir: string) {
  const live = new Set([...preparedDownloads.values()].map((d) => path.basename(d.file)));
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(`${EXPORT_PREFIX}-`) && !live.has(name)) fs.unlink(path.join(dir, name), () => {});
  }
}

// POST /api/admin/backup/export/prepare — builds the zip and returns a short-lived download link
router.post('/export/prepare', authenticate, async (req: Request, res: Response) => {
  if (!requireSuperAdmin(req, res)) return;

  try {
    const file = await saveBackupToDisk(EXPORT_PREFIX);
    const token = crypto.randomBytes(32).toString('hex');
    const filename = `sclab-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    preparedDownloads.set(token, { file, filename, expires: Date.now() + DOWNLOAD_TTL_MS });
    sweepStaleExports(path.dirname(file)); // after set(), so the new file counts as live
    setTimeout(() => dropPrepared(token), DOWNLOAD_TTL_MS).unref();

    await logAuditEvent({
      userId: req.user!.id,
      action: 'EXPORT',
      entityType: 'full_backup',
      remarks: 'Full data export (database + uploaded files)',
    });

    res.json({ url: `/api/admin/backup/download/${token}`, filename, size: fs.statSync(file).size });
  } catch (err: any) {
    console.error('Backup export failed:', err);
    res.status(500).json({ error: 'Export failed' });
  }
});

/**
 * GET /api/admin/backup/download/:token — mounted in index.ts ahead of the auth gateway,
 * because a browser download cannot send the Bearer header. The unguessable token issued
 * to the super admin above is the credential; it expires after DOWNLOAD_TTL_MS.
 */
export function downloadPreparedBackup(req: Request, res: Response) {
  const d = preparedDownloads.get(String(req.params.token));
  if (!d || d.expires < Date.now() || !fs.existsSync(d.file)) {
    return res.status(404).type('text/plain').send('This download link has expired. Go back to Settings and click Export Data again.');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.download(d.file, d.filename);
}

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sclab-import-'));
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB
  fileFilter: (_req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() !== '.zip') {
      return cb(new Error('Only .zip backup files are accepted'));
    }
    cb(null, true);
  },
});

// POST /api/admin/backup/import — restores the database + uploaded files from a backup zip.
// Always takes an automatic safety snapshot of the current state first.
router.post('/import', authenticate, (req: Request, res: Response, next) => {
  // Reject before multer writes a (potentially 2GB) upload to disk.
  if (requireSuperAdmin(req, res)) next();
}, upload.single('backup'), async (req: Request, res: Response) => {

  if (!req.file) {
    return res.status(400).json({ error: 'No backup file provided' });
  }

  try {
    await logAuditEvent({
      userId: req.user!.id,
      action: 'IMPORT_START',
      entityType: 'full_backup',
      remarks: `Data import started from uploaded file: ${req.file.originalname}`,
    });

    const { preImportBackupPath } = await restoreFromBackup(req.file.path);

    await logAuditEvent({
      userId: req.user!.id,
      action: 'IMPORT_COMPLETE',
      entityType: 'full_backup',
      remarks: `Data import completed. Pre-import safety snapshot: ${preImportBackupPath}`,
    });

    res.json({
      message: 'Data restored successfully. All existing sessions have been invalidated — please log in again.',
      preImportBackupPath,
    });
  } catch (err: any) {
    console.error('Backup import failed:', err);
    res.status(500).json({ error: `Import failed: ${err.message}` });
  } finally {
    fs.unlink(req.file.path, () => {});
  }
});

export default router;
