-- Gate 0 冒烟测试数据：两个 org、三个学生、一道平台题、三条答题。
-- 固定 UUID，可重复执行；只用于本地/CI，不进入生产。
BEGIN;

INSERT INTO orgs (id, type, name, slug, status, plan_id, deployment_mode, settings)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'personal', 'Gate0 学生 A', 'gate0-a', 'active', 'free', 'cloud', '{}'::jsonb),
  ('22222222-2222-2222-2222-222222222222', 'personal', 'Gate0 学生 B', 'gate0-b', 'active', 'free', 'cloud', '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (id, phone, name, status)
VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '13000000001', 'Gate0-A1', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '13000000002', 'Gate0-A2', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '13000000003', 'Gate0-B1', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO memberships (id, org_id, user_id, role, status, joined_at)
VALUES
  ('10000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'student', 'active', now()),
  ('10000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002', 'student', 'active', now()),
  ('10000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001', 'student', 'active', now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO knowledge_points
  (id, subject_id, name, domain, grade, semester, chapter, type, description, mastery_criteria, source, source_version, license)
VALUES
  ('cnm_gate0_001', 'math', '有理数的加法', '数与代数', 7, '上', '第一章', 'procedural',
   '掌握异号两数相加的法则。', '["能正确计算两个有理数的和"]'::jsonb,
   'gate0', 'v1', 'self-authored')
ON CONFLICT (id) DO NOTHING;

INSERT INTO questions
  (id, owner_org_id, creator_user_id, visibility, subject_id, stem, type, options, answer, solution,
   difficulty, source, source_ref, license, verified, verified_at, status)
VALUES
  ('33333333-3333-3333-3333-333333333333', NULL, NULL, 'platform', 'math',
   '计算：-3 + 5 = ?', 'single_choice',
   '[{"key":"A","text":"2"},{"key":"B","text":"-2"}]'::jsonb,
   '{"value":"A"}'::jsonb,
   '异号两数相加，取绝对值较大的符号，用较大绝对值减去较小绝对值。',
   2, 'manual', 'gate0-q1', 'self-authored', true, now(), 'published')
ON CONFLICT (id) DO NOTHING;

INSERT INTO question_knowledge_points (question_id, knowledge_point_id, weight, is_primary)
VALUES
  ('33333333-3333-3333-3333-333333333333', 'cnm_gate0_001', 1.0, true)
ON CONFLICT DO NOTHING;

INSERT INTO attempts
  (id, org_id, user_id, question_id, context, client_attempt_id, answer, is_correct, score, grading_method, duration_ms, hints_used, client_meta)
VALUES
  ('44444444-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001',
   '33333333-3333-3333-3333-333333333333', 'practice', 'gate0-a1', '{"value":"A"}'::jsonb, true, 1.0, 'deterministic', 30000, 0, '{"source":"gate0"}'::jsonb),
  ('44444444-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002',
   '33333333-3333-3333-3333-333333333333', 'practice', 'gate0-a2', '{"value":"B"}'::jsonb, false, 0.0, 'deterministic', 45000, 0, '{"source":"gate0"}'::jsonb),
  ('44444444-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001',
   '33333333-3333-3333-3333-333333333333', 'practice', 'gate0-b1', '{"value":"A"}'::jsonb, true, 1.0, 'deterministic', 25000, 0, '{"source":"gate0"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

COMMIT;
