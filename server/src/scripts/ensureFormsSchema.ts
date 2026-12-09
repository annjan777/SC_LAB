import { query } from '../config/database.js';

// Phase 5: SC Lab Forms (replaces Google Forms). Idempotent; runs on every boot.
export const FORMS_DDL = `
CREATE TABLE IF NOT EXISTS forms (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  title text NOT NULL,
  description text,
  audience_all boolean NOT NULL DEFAULT false,
  deadline timestamptz,
  is_closed boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS form_questions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  form_id uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  position int NOT NULL,
  type text NOT NULL CHECK (type IN ('short_text','long_text','multiple_choice','checkboxes','dropdown','date','time','number','file','linear_scale')),
  title text NOT NULL,
  help_text text,
  required boolean NOT NULL DEFAULT false,
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_form_questions_form ON form_questions(form_id, position);

CREATE TABLE IF NOT EXISTS form_audience (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  form_id uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  role_id uuid REFERENCES roles(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  CHECK ((role_id IS NULL) <> (user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_form_audience_form ON form_audience(form_id);
CREATE INDEX IF NOT EXISTS idx_form_audience_user ON form_audience(user_id);
CREATE INDEX IF NOT EXISTS idx_form_audience_role ON form_audience(role_id);

CREATE TABLE IF NOT EXISTS form_responses (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  form_id uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('submitted','skipped')),
  skip_reason text,
  submitted_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (form_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_form_responses_user ON form_responses(user_id);

CREATE TABLE IF NOT EXISTS form_answers (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  response_id uuid NOT NULL REFERENCES form_responses(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES form_questions(id) ON DELETE CASCADE,
  value jsonb,
  file_path text,
  file_name text,
  UNIQUE (response_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_form_answers_question ON form_answers(question_id);
`;

export async function ensureFormsSchema(): Promise<void> {
  await query(FORMS_DDL);
}
