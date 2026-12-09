import { query } from '../config/database.js';

// Phase 3/4: notification email settings, email log/queue, digest log, leave decision tokens.
export const NOTIFICATIONS_DDL = `
CREATE TABLE IF NOT EXISTS user_email_settings (
  user_id uuid PRIMARY KEY REFERENCES user_profiles(id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
  updated_at timestamptz DEFAULT now()
);

-- Every queued email; also the work queue (status 'queued' rows are sent oldest first, one at a time).
CREATE TABLE IF NOT EXISTS email_log (
  id bigserial PRIMARY KEY,
  type text NOT NULL,
  recipient_user_id uuid REFERENCES user_profiles(id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  subject text NOT NULL,
  body_text text,
  body_html text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts int NOT NULL DEFAULT 0,
  error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_email_log_queue ON email_log(next_attempt_at) WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS email_digest_log (
  user_id uuid NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  sent_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, week_start)
);

CREATE TABLE IF NOT EXISTS leave_decision_tokens (
  token_hash text PRIMARY KEY,
  leave_request_id uuid NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('approve', 'reject')),
  admin_id uuid NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz DEFAULT now()
);
`;

export async function ensureNotificationsSchema(): Promise<void> {
  await query(NOTIFICATIONS_DDL);
}
