import { query } from '../config/database.js';

// Phase 2: several files on each purchase request.
export async function ensurePhase2Schema(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS purchase_request_files (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      purchase_request_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
      original_name text NOT NULL,
      stored_path text NOT NULL,
      mime_type text NOT NULL,
      size_bytes bigint NOT NULL,
      uploaded_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
      created_at timestamptz DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_purchase_request_files_request ON purchase_request_files(purchase_request_id, created_at);
  `);
}
