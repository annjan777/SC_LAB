/**
 * Phase 2: several files on each purchase request.
 * Runs the real route behind the real auth + RBAC middleware on a random port, against the configured DB.
 * Run: npx tsx src/tests/phase2.test.ts
 */
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'net';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-uploads-'));
const JWT_SECRET = process.env.JWT_SECRET || 'sc-lab-jwt-secret-change-in-production';

const { query, pool } = await import('../config/database.js');
const { optionalAuthenticate } = await import('../middleware/auth.js');
const { enforceRbac } = await import('../middleware/rbacMiddleware.js');
const { ensurePhase2Schema } = await import('../scripts/ensurePhase2Schema.js');
const { default: router, isAllowedFile, requestFilePaths } = await import('../routes/purchaseRequestFiles.js');

let passed = 0, failed = 0;
function check(name: string, ok: boolean, extra = '') {
  if (ok) { passed++; console.log(`✅ [PASS] ${name}`); } else { failed++; console.log(`❌ [FAIL] ${name} ${extra}`); }
}

const created: string[] = [];
async function makeUser(label: string, role: 'user' | 'admin') {
  const id = crypto.randomUUID();
  const email = `phase2_${label}_${Date.now()}@example.com`;
  await query(`INSERT INTO users (id, email, password_hash) VALUES ($1, $2, 'x')`, [id, email]);
  await query(
    `INSERT INTO user_profiles (id, email, full_name, user_role, role_id, is_active)
     VALUES ($1, $2, $3, $4, (SELECT id FROM roles WHERE LOWER(name) = $4), true)`,
    [id, email, `Phase2 ${label}`, role]
  );
  created.push(id);
  return { id, token: jwt.sign({ userId: id, email }, JWT_SECRET, { expiresIn: '1h' }) };
}

const PDF = { name: 'quotation.pdf', type: 'application/pdf', body: Buffer.from('%PDF-1.4 test') };
const JPG = { name: 'photo 1.jpg', type: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) };
const PNG = { name: '../../evil/photo2.png', type: 'image/png', body: Buffer.from([0x89, 0x50, 0x4e, 0x47]) };
const INVOICE = { name: 'invoice.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from('PK..') };

async function main() {
  await ensurePhase2Schema();
  const app = express();
  app.use('/api', optionalAuthenticate, enforceRbac);
  app.use('/api/purchase-request-files', router);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/purchase-request-files`;

  try {
    // Pure validation
    check('pdf/docx/xlsx/jpg/png accepted with matching mime', isAllowedFile('a.PDF', 'application/pdf') && isAllowedFile('b.jpeg', 'image/jpeg') && isAllowedFile('c.xlsx', INVOICE.type));
    check('.exe and mismatched mime refused', !isAllowedFile('a.exe', 'application/pdf') && !isAllowedFile('a.pdf', 'application/x-msdownload') && !isAllowedFile('a.png.exe', 'image/png'));

    const requester = await makeUser('requester', 'user');
    const other = await makeUser('other', 'user');
    const admin = await makeUser('admin', 'admin');
    const pr = (await query(
      `INSERT INTO purchase_requests (item_name, category, quantity, purpose, estimated_cost, status, requested_by)
       VALUES ('Phase2 pipettes', 'Consumables', 2, 'test', 100, 'submitted', $1) RETURNING id`,
      [requester.id]
    )).rows[0];

    const auth = (u: { token: string }) => ({ Authorization: `Bearer ${u.token}` });
    const send = (u: { token: string }, files: Array<{ name: string; type: string; body: Buffer }>) => {
      const fd = new FormData();
      for (const f of files) fd.append('files', new Blob([new Uint8Array(f.body)], { type: f.type }), f.name);
      return fetch(`${base}/request/${pr.id}`, { method: 'POST', headers: auth(u), body: fd });
    };

    // Requester creates with a PDF and two images in one upload
    const up = await send(requester, [PDF, JPG, PNG]);
    const upBody = await up.json();
    check('requester uploads 3 files in one request (201)', up.status === 201 && upBody.length === 3, JSON.stringify(upBody));

    const rows = (await query('SELECT * FROM purchase_request_files WHERE purchase_request_id = $1', [pr.id])).rows;
    check('stored names are random, inside purchase-request-files/', rows.every((r: any) =>
      /^purchase-request-files\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(r.stored_path) && fs.existsSync(path.join(process.env.UPLOAD_DIR!, r.stored_path))));
    check('original name keeps only the base name', rows.some((r: any) => r.original_name === 'photo2.png'));

    // Admin sees all three, then adds an invoice
    let list = await fetch(`${base}/request/${pr.id}`, { headers: auth(admin) });
    let files = await list.json();
    check('admin lists all 3 files', list.status === 200 && files.length === 3);
    const inv = await send(admin, [INVOICE]);
    check('admin adds an invoice (201)', inv.status === 201);
    list = await fetch(`${base}/request/${pr.id}`, { headers: auth(requester) });
    files = await list.json();
    check('requester now sees 4 files with uploader names', files.length === 4 && files.every((f: any) => f.uploader_name));
    const invoiceRow = files.find((f: any) => f.original_name === 'invoice.xlsx');
    check('requester cannot delete the admin\'s file (can_delete false)', invoiceRow && invoiceRow.can_delete === false);

    // Download: right type and original name
    const pdfRow = files.find((f: any) => f.original_name === 'quotation.pdf');
    const dl = await fetch(`${base}/download/${pdfRow.id}`, { headers: auth(requester) });
    const dlBody = Buffer.from(await dl.arrayBuffer());
    check('download returns bytes, Content-Type and filename', dl.status === 200 && dlBody.equals(PDF.body)
      && dl.headers.get('content-type')!.startsWith('application/pdf')
      && /attachment; filename="quotation.pdf"/.test(dl.headers.get('content-disposition') || ''));
    const jpgRow = files.find((f: any) => f.original_name === 'photo 1.jpg');
    const inline = await fetch(`${base}/download/${jpgRow.id}?inline=1&token=${requester.token}`);
    check('inline preview via token link', inline.status === 200 && /^inline/.test(inline.headers.get('content-disposition') || ''));

    // A different non-admin user: no list, download or delete
    const oList = await fetch(`${base}/request/${pr.id}`, { headers: auth(other) });
    const oDl = await fetch(`${base}/download/${pdfRow.id}`, { headers: auth(other) });
    const oDel = await fetch(`${base}/${pdfRow.id}`, { method: 'DELETE', headers: auth(other) });
    const oUp = await send(other, [PDF]);
    check('other user: list 403/404', [403, 404].includes(oList.status), String(oList.status));
    check('other user: download 403/404', [403, 404].includes(oDl.status), String(oDl.status));
    check('other user: delete 403/404 and file kept', [403, 404].includes(oDel.status)
      && (await query('SELECT 1 FROM purchase_request_files WHERE id = $1', [pdfRow.id])).rows.length === 1);
    check('other user: upload 403/404', [403, 404].includes(oUp.status));
    check('no token: 401', (await fetch(`${base}/request/${pr.id}`)).status === 401);

    // Rejections
    const exe = await send(requester, [{ name: 'setup.exe', type: 'application/x-msdownload', body: Buffer.from('MZ') }]);
    const exeBody = await exe.json();
    check('.exe rejected with a clear message', exe.status === 400 && /Only PDF, Word/.test(exeBody.error), JSON.stringify(exeBody));
    const fake = await send(requester, [{ name: 'notes.pdf', type: 'text/html', body: Buffer.from('<script>') }]);
    check('pdf name with wrong mime rejected', fake.status === 400);
    const big = await send(requester, [{ name: 'big.pdf', type: 'application/pdf', body: Buffer.alloc(11 * 1024 * 1024) }]);
    const bigBody = await big.json();
    check('11 MB file rejected', big.status === 400 && /10 MB/.test(bigBody.error), JSON.stringify(bigBody));
    const empty = await fetch(`${base}/request/${pr.id}`, { method: 'POST', headers: auth(requester), body: new FormData() });
    check('upload with no files rejected', empty.status === 400);
    const dirFiles = fs.readdirSync(path.join(process.env.UPLOAD_DIR!, 'purchase-request-files'));
    check('rejected uploads leave no files on disk', dirFiles.length === 4, String(dirFiles.length));
    check('unknown request id is 404', (await fetch(`${base}/request/${crypto.randomUUID()}`, { headers: auth(admin) })).status === 404);

    // Deletes: uploader removes own file; admin removes anyone's
    const ownDel = await fetch(`${base}/${jpgRow.id}`, { method: 'DELETE', headers: auth(requester) });
    check('requester deletes own file and it leaves disk', ownDel.status === 200
      && !fs.existsSync(path.join(process.env.UPLOAD_DIR!, rows.find((r: any) => r.id === jpgRow.id).stored_path)));
    const reqDelAdmin = await fetch(`${base}/${invoiceRow.id}`, { method: 'DELETE', headers: auth(requester) });
    check('requester cannot delete admin\'s file (403)', reqDelAdmin.status === 403);
    const adminDel = await fetch(`${base}/${pdfRow.id}`, { method: 'DELETE', headers: auth(admin) });
    check('admin deletes requester\'s file', adminDel.status === 200);

    // Cascade; the crud delete unlinks what requestFilePaths lists
    const leftover = await requestFilePaths(pr.id);
    const leftRows = (await query('SELECT 1 FROM purchase_request_files WHERE purchase_request_id = $1', [pr.id])).rows.length;
    check('requestFilePaths finds every remaining file on disk', leftRows > 0 && leftover.length === leftRows && leftover.every((p) => fs.existsSync(p)));
    await query('DELETE FROM purchase_requests WHERE id = $1', [pr.id]);
    check('rows cascade when the request is deleted',
      (await query('SELECT 1 FROM purchase_request_files WHERE purchase_request_id = $1', [pr.id])).rows.length === 0);
  } finally {
    server.close();
    for (const id of created) {
      await query('DELETE FROM purchase_requests WHERE requested_by = $1', [id]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE performed_by = $1', [id]).catch(() => {});
      await query('DELETE FROM user_profiles WHERE id = $1', [id]).catch(() => {});
      await query('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    }
    fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
    await pool.end();
  }
  console.log(`\nPhase 2: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
