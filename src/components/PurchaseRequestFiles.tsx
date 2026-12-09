import { useEffect, useRef, useState } from 'react';
import { Paperclip, FileText, FileSpreadsheet, Image as ImageIcon, Download, Trash2, X, Upload } from 'lucide-react';
import { api, getStoredToken } from '../lib/api';
import { Modal, Button } from './ui';

// Mirrors server/src/routes/purchaseRequestFiles.ts; the server checks again.
const ALLOWED_EXT = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png'];
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ALLOWED_EXT.join(',');

export interface PurchaseRequestFile {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploader_name: string | null;
  created_at: string;
  can_delete: boolean;
}

export const formatSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

/** Splits chosen files into ones the server will take and a plain message about the rest. */
function checkFiles(list: FileList | File[]): { ok: File[]; error: string } {
  const ok: File[] = [];
  const bad: string[] = [];
  for (const f of Array.from(list)) {
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) bad.push(`${f.name}: only PDF, Word, Excel, JPG or PNG`);
    else if (f.size > MAX_BYTES) bad.push(`${f.name}: larger than 10 MB`);
    else ok.push(f);
  }
  return { ok, error: bad.length ? `Not added — ${bad.join('; ')}` : '' };
}

export async function uploadPurchaseRequestFiles(requestId: string, files: File[]) {
  const fd = new FormData();
  files.forEach((f) => fd.append('files', f));
  return api.upload<PurchaseRequestFile[]>(`/api/purchase-request-files/request/${requestId}`, fd);
}

function FileTypeIcon({ name, mime }: { name: string; mime: string }) {
  const cls = 'w-5 h-5 shrink-0';
  if (mime.startsWith('image/')) return <ImageIcon className={`${cls} text-purple-500`} />;
  if (/\.xlsx?$/i.test(name)) return <FileSpreadsheet className={`${cls} text-green-600`} />;
  if (/\.docx?$/i.test(name)) return <FileText className={`${cls} text-blue-600`} />;
  return <FileText className={`${cls} text-red-600`} />;
}

/** Big "Add files" button wrapping a hidden multi-file input. */
function AddFilesButton({ onPick, disabled, label = 'Add files' }: { onPick: (files: FileList) => void; disabled?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden"
        onChange={(e) => { if (e.target.files?.length) onPick(e.target.files); e.target.value = ''; }} />
      <button type="button" disabled={disabled} onClick={() => input.current?.click()}
        className="w-full min-h-[56px] flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 dark:border-slate-700 text-sm font-medium text-gray-700 dark:text-slate-200 hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        <Paperclip className="w-5 h-5" /> {label}
      </button>
      <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">Quotation, invoice or photos. PDF, Word, Excel, JPG or PNG, up to 10 MB each.</p>
    </>
  );
}

const rowCls = 'flex items-center gap-3 rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-2';
const iconBtn = 'inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-md text-gray-500 hover:bg-gray-100 dark:text-slate-400 dark:hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/** Files chosen in the New Purchase Request form; uploaded by the caller after the request exists. */
export function PurchaseRequestFilePicker({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const [error, setError] = useState('');
  return (
    <div>
      <p className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5">Files</p>
      <AddFilesButton onPick={(list) => { const { ok, error } = checkFiles(list); setError(error); onChange([...files, ...ok]); }} />
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
      {files.length > 0 && (
        <ul className="mt-2 space-y-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className={rowCls}>
              <FileTypeIcon name={f.name} mime={f.type} />
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-900 dark:text-slate-100 truncate">{f.name}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">{formatSize(f.size)}</p>
              </div>
              <button type="button" className={iconBtn} aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}>
                <X className="w-5 h-5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** File list on the request detail view: download, preview images, delete where allowed, add more. */
export function PurchaseRequestFileList({ requestId, canAdd }: { requestId: string; canAdd: boolean }) {
  const [files, setFiles] = useState<PurchaseRequestFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<PurchaseRequestFile | null>(null);

  const load = async () => {
    const { data, error } = await api.get<PurchaseRequestFile[]>(`/api/purchase-request-files/request/${requestId}`);
    if (error) setError(error.message); else setFiles(data || []);
    setLoading(false);
  };
  useEffect(() => { setLoading(true); setError(''); load(); }, [requestId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fileUrl = (f: PurchaseRequestFile, inline = false) =>
    `/api/purchase-request-files/download/${f.id}?${inline ? 'inline=1&' : ''}token=${encodeURIComponent(getStoredToken() || '')}`;

  const add = async (list: FileList) => {
    const { ok, error: pickError } = checkFiles(list);
    setError(pickError);
    if (!ok.length) return;
    setBusy(true);
    const { error } = await uploadPurchaseRequestFiles(requestId, ok);
    if (error) setError(error.message);
    await load();
    setBusy(false);
  };

  const remove = async (f: PurchaseRequestFile) => {
    if (!window.confirm(`Remove "${f.original_name}"?`)) return;
    const { error } = await api.delete(`/api/purchase-request-files/${f.id}`);
    if (error) setError(error.message); else setFiles((prev) => prev.filter((x) => x.id !== f.id));
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">Files{files.length ? ` (${files.length})` : ''}</h3>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {loading ? (
        <p className="text-sm text-gray-500 dark:text-slate-400">Loading files…</p>
      ) : files.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-slate-400">No files yet.</p>
      ) : (
        <ul className="space-y-2">
          {files.map((f) => {
            const isImage = f.mime_type.startsWith('image/');
            return (
              <li key={f.id} className={rowCls}>
                <FileTypeIcon name={f.original_name} mime={f.mime_type} />
                <div className="flex-1 min-w-0">
                  {isImage ? (
                    <button type="button" onClick={() => setPreview(f)} className="block max-w-full text-left text-sm text-blue-600 dark:text-blue-400 hover:underline truncate">{f.original_name}</button>
                  ) : (
                    <a href={fileUrl(f, f.mime_type === 'application/pdf')} target="_blank" rel="noopener noreferrer" className="block text-sm text-blue-600 dark:text-blue-400 hover:underline truncate">{f.original_name}</a>
                  )}
                  <p className="text-xs text-gray-500 dark:text-slate-400 truncate">
                    {formatSize(f.size_bytes)} · {f.uploader_name || 'Unknown'} · {new Date(f.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                </div>
                <a href={fileUrl(f)} download={f.original_name} className={iconBtn} aria-label={`Download ${f.original_name}`} title="Download">
                  <Download className="w-5 h-5" />
                </a>
                {f.can_delete && (
                  <button type="button" className={`${iconBtn} hover:text-red-600`} aria-label={`Remove ${f.original_name}`} title="Remove" onClick={() => remove(f)}>
                    <Trash2 className="w-5 h-5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (busy
        ? <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-slate-400 min-h-[56px]"><Upload className="w-4 h-4" /> Uploading…</p>
        : <AddFilesButton onPick={add} label="Add more files" />)}

      <Modal open={!!preview} onClose={() => setPreview(null)} size="xl" title={preview?.original_name || ''}
        footer={<Button onClick={() => setPreview(null)}>Close</Button>}>
        {preview && <img src={fileUrl(preview, true)} alt={preview.original_name} className="max-w-full max-h-[70vh] mx-auto rounded" />}
      </Modal>
    </div>
  );
}
