-- Load after the server has started once (it creates the tables and the built-in admin):
--   psql -d <test db> -f e2e/seed-local.sql
-- then, for the built-in admin used by the tests:
--   UPDATE user_profiles SET require_password_change = false, is_profile_completed = true WHERE id = '00000000-0000-0000-0000-000000000001';
-- Local test data for clicking through the release (fictional people only).
-- IDs for admin, priya and rahul match e2e/qa5-ui.spec.ts.
WITH people(id, email, full_name, tier, dept) AS (VALUES
  ('00000000-0000-0000-0000-000000000001'::uuid, 'admin@test.local',        'Lab Super Admin', 'super_admin', 'Administration'),
  ('d0000000-0000-4000-8000-000000000100'::uuid, 'asha@demo.sclab.local',   'Asha Admin',      'admin',       'Administration'),
  ('d0000000-0000-4000-8000-000000000101'::uuid, 'priya@demo.sclab.local',  'Priya Sharma',    'user',        'Biotechnology'),
  ('d0000000-0000-4000-8000-000000000104'::uuid, 'rahul@demo.sclab.local',  'Rahul Verma',     'user',        'Electronics')
), extra AS (
  SELECT ('d0000000-0000-4000-8000-' || lpad((200 + g)::text, 12, '0'))::uuid AS id,
         'member' || g || '@demo.sclab.local' AS email,
         (ARRAY['Zoya','Arjun','Meera','Kabir','Ishaan','Ananya','Rohan','Tara','Vikram','Nisha'])[1 + g % 10] || ' '
           || (ARRAY['Iyer','Banerjee','Khan','Patel','Das','Nair','Gupta','Roy','Singh','Menon'])[1 + (g / 10) % 10] AS full_name,
         'user' AS tier,
         (ARRAY['Biotechnology','Electronics','Mechanical','Chemistry'])[1 + g % 4] AS dept
  FROM generate_series(1, 40) g
), everyone AS (SELECT * FROM people UNION ALL SELECT * FROM extra),
ins_users AS (
  INSERT INTO users (id, email, password_hash) SELECT id, email, 'x' FROM everyone ON CONFLICT (id) DO NOTHING
)
INSERT INTO user_profiles (id, full_name, email, user_role, role_id, is_active, department, designation,
  project_name, project_code, project_start_date, project_end_date, staff_contract_start_date, staff_contract_end_date,
  is_profile_completed)
SELECT e.id, e.full_name, e.email, e.tier,
       (SELECT id FROM roles WHERE name = CASE WHEN e.tier = 'user' THEN 'user' ELSE 'admin' END),
       true, e.dept, 'Research Fellow', 'Demo Project', 'DEMO-01', '2026-01-01', '2027-12-31', '2026-01-01', '2027-12-31', true
FROM everyone e
ON CONFLICT (id) DO NOTHING;
