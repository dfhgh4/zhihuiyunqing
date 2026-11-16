CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ========== 租户 ==========
CREATE TABLE orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('personal','school','training','internal')),
  name text NOT NULL,
  slug text UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  plan_id text,
  deployment_mode text NOT NULL DEFAULT 'cloud' CHECK (deployment_mode IN ('cloud','private')),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text,
  email text,
  wechat_open_id text,
  name text,
  avatar_url text,
  password_hash text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','deleted')),
  age_band text CHECK (age_band IN ('under14','age_14_17','adult')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX users_phone_uq ON users(phone) WHERE phone IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_email_uq ON users(lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_wechat_uq ON users(wechat_open_id) WHERE wechat_open_id IS NOT NULL AND deleted_at IS NULL;

-- 内部运营 org：承载内容运营、公共内容审核与评测跑批（ai_runs.org_id 等），迁移 seed 幂等创建。
INSERT INTO orgs(id, type, name, slug, status) VALUES
  ('00000000-0000-0000-0000-000000000001', 'internal', '平台内部运营', 'internal', 'active')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE student_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  student_code text NOT NULL,
  password_hash text,
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','disabled')),
  failed_attempts smallint NOT NULL DEFAULT 0,
  locked_until timestamptz,
  activation_token_hash text,
  activation_expires_at timestamptz,
  reset_token_hash text,
  reset_expires_at timestamptz,
  activated_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id),
  UNIQUE (org_id, student_code),
  CHECK (status <> 'active' OR password_hash IS NOT NULL)
);
CREATE UNIQUE INDEX student_credentials_activation_uq
  ON student_credentials(activation_token_hash) WHERE activation_token_hash IS NOT NULL;
CREATE UNIQUE INDEX student_credentials_reset_uq
  ON student_credentials(reset_token_hash) WHERE reset_token_hash IS NOT NULL;

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type text NOT NULL CHECK (subject_type IN ('phone','email')),
  subject_hash text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('login','reset','guardian_verify')),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 5,
  consumed_at timestamptz,
  request_ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_subject_purpose_idx ON otp_challenges(subject_hash, purpose, created_at DESC);
CREATE INDEX otp_expiry_idx ON otp_challenges(expires_at) WHERE consumed_at IS NULL;
-- otp_challenges 仅服务手机/邮箱用户的登录与找回；机构学生走 student_credentials（激活码 + 学号密码），不使用 OTP。

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','teacher','student','parent','content_editor','support')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','disabled')),
  external_id text,
  title text,
  joined_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id, role)
);
CREATE INDEX memberships_user_idx ON memberships(user_id);
CREATE INDEX memberships_org_role_idx ON memberships(org_id, role);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expires_idx ON sessions(expires_at);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  phone text,
  email text,
  role text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);

CREATE TABLE guardian_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guardian_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  relation text NOT NULL DEFAULT 'parent' CHECK (relation IN ('parent','guardian','other')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  consent_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX guardian_links_unique_idx
  ON guardian_links(guardian_user_id, student_user_id, COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  subject_user_id uuid NOT NULL REFERENCES users(id),
  org_id uuid REFERENCES orgs(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('privacy','data_processing','school_share','recording','marketing','parental_consent')),
  version text NOT NULL,
  granted boolean NOT NULL,
  granted_at timestamptz,
  revoked_at timestamptz,
  ip inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE guardian_links
  ADD CONSTRAINT guardian_links_consent_fk
  FOREIGN KEY (consent_id) REFERENCES consents(id) ON DELETE SET NULL;

-- guardian_links.org_id=NULL 仅表示学生 personal org 的家长授权。
-- 查看 school/training 数据必须使用相同 org_id 的 active link 和有效 school_share consent。

-- ========== 课程 ==========
CREATE TABLE subjects (
  id text PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO subjects(id, name) VALUES
  ('math','数学'),('physics','物理'),('chemistry','化学'),
  ('geography','地理'),('chinese','语文'),('english','英语');

CREATE TABLE knowledge_points (
  id text PRIMARY KEY,
  subject_id text NOT NULL REFERENCES subjects(id),
  name text NOT NULL,
  domain text,
  grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 14),
  semester text CHECK (semester IN ('上','下','全')),
  chapter text,
  type text CHECK (type IN ('conceptual','procedural','reasoning','application','modeling')),
  description text,
  mastery_criteria jsonb NOT NULL DEFAULT '[]'::jsonb,
  diagnostic_question jsonb,
  source text,
  source_version text,
  license text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kp_subject_grade_idx ON knowledge_points(subject_id, grade, semester);

CREATE TABLE prerequisite_edges (
  id bigserial PRIMARY KEY,
  topic_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  prerequisite_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  strength text NOT NULL DEFAULT 'hard' CHECK (strength IN ('hard','soft')),
  reason text,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (topic_id, prerequisite_id),
  CHECK (topic_id <> prerequisite_id)
);
CREATE INDEX prereq_topic_idx ON prerequisite_edges(topic_id);
CREATE INDEX prereq_prereq_idx ON prerequisite_edges(prerequisite_id);

CREATE TABLE misconceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  visibility text NOT NULL DEFAULT 'platform' CHECK (visibility IN ('platform','org')),
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  label text NOT NULL,
  description text NOT NULL,
  evidence_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  remediation text,
  source text,
  source_version text,
  verified boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((visibility = 'platform' AND org_id IS NULL) OR (visibility = 'org' AND org_id IS NOT NULL))
);
CREATE INDEX misconceptions_kp_idx ON misconceptions(knowledge_point_id, verified);
CREATE UNIQUE INDEX misconceptions_scope_uq
  ON misconceptions(knowledge_point_id, label, COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- taxonomy 导入必须额外执行全图环检测；仅有 CHECK 无法防止多节点环。
-- 有环时整批拒绝导入，运行时不得“跳过环边”掩盖数据问题。

CREATE TABLE curriculum_standards (
  id text PRIMARY KEY,
  subject_id text NOT NULL REFERENCES subjects(id),
  code text NOT NULL,
  title text,
  text text NOT NULL,
  stage text,
  source text,
  source_page text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kp_standards (
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  standard_id text NOT NULL REFERENCES curriculum_standards(id) ON DELETE CASCADE,
  confidence numeric(3,2) NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  note text,
  PRIMARY KEY (knowledge_point_id, standard_id)
);

-- ========== 题库 ==========
CREATE TABLE questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  creator_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('platform','org','private')),
  subject_id text NOT NULL REFERENCES subjects(id),
  stem text NOT NULL,
  type text NOT NULL CHECK (type IN ('single_choice','multi_choice','fill_blank','short_answer','proof','calculation')),
  options jsonb,
  answer jsonb NOT NULL,
  solution text,
  difficulty smallint NOT NULL DEFAULT 3 CHECK (difficulty BETWEEN 1 AND 5),
  source text NOT NULL DEFAULT 'imported' CHECK (source IN ('taxonomy','generated','teacher','imported','manual')),
  source_ref text,
  source_version text,
  license text,
  verified boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (visibility = 'platform' AND owner_org_id IS NULL)
    OR (visibility IN ('org','private') AND owner_org_id IS NOT NULL)
  ),
  CHECK (visibility <> 'private' OR creator_user_id IS NOT NULL)
);
CREATE UNIQUE INDEX questions_source_ref_uq
  ON questions(source, source_ref, COALESCE(owner_org_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE source_ref IS NOT NULL;
CREATE INDEX questions_owner_visibility_idx ON questions(owner_org_id, visibility, status);
CREATE INDEX questions_subject_difficulty_idx ON questions(subject_id, difficulty);
CREATE INDEX questions_status_idx ON questions(status);
CREATE INDEX questions_stem_trgm_idx ON questions USING gin (stem gin_trgm_ops);

CREATE TABLE question_knowledge_points (
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  weight numeric(3,2) NOT NULL DEFAULT 1.0 CHECK (weight > 0 AND weight <= 1),
  is_primary boolean NOT NULL DEFAULT false,
  PRIMARY KEY (question_id, knowledge_point_id)
);
CREATE INDEX qkp_kp_idx ON question_knowledge_points(knowledge_point_id);
CREATE UNIQUE INDEX question_kp_primary_uq ON question_knowledge_points(question_id) WHERE is_primary;

-- ========== 学习 ==========
CREATE TABLE attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES questions(id),
  context text NOT NULL DEFAULT 'practice' CHECK (context IN ('personal','diagnostic','practice','assignment','review')),
  assignment_id uuid,
  client_attempt_id text,
  answer jsonb,
  is_correct boolean,
  score numeric(5,4) CHECK (score BETWEEN 0 AND 1),
  grading_method text CHECK (grading_method IN ('deterministic','ai','human')),
  graded_at timestamptz,
  duration_ms integer,
  hints_used smallint NOT NULL DEFAULT 0,
  client_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attempts_user_time_idx ON attempts(user_id, created_at DESC);
CREATE INDEX attempts_org_time_idx ON attempts(org_id, created_at DESC);
CREATE INDEX attempts_question_idx ON attempts(question_id);
CREATE UNIQUE INDEX attempts_client_idem_uq
  ON attempts(org_id, user_id, client_attempt_id) WHERE client_attempt_id IS NOT NULL;

CREATE TABLE diagnoses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_kp_id text REFERENCES knowledge_points(id),
  root_kp_id text REFERENCES knowledge_points(id),
  ranking_score numeric(5,4),
  confidence numeric(3,2) CHECK (confidence BETWEEN 0 AND 1),
  evidence_level text NOT NULL DEFAULT 'none' CHECK (evidence_level IN ('none','low','medium','high')),
  calibration_version text,
  graph_version text,
  recommended_probe_kp_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','review','insufficient_evidence','no_issue','failed')),
  model_run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'ready' OR (target_kp_id IS NOT NULL AND root_kp_id IS NOT NULL)),
  CHECK (status <> 'insufficient_evidence' OR root_kp_id IS NULL)
);
CREATE INDEX diagnoses_user_time_idx ON diagnoses(user_id, created_at DESC);
CREATE INDEX diagnoses_root_kp_idx ON diagnoses(root_kp_id);

CREATE TABLE diagnosis_attempts (
  diagnosis_id uuid NOT NULL REFERENCES diagnoses(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id),
  evidence_role text NOT NULL DEFAULT 'historical' CHECK (evidence_role IN ('current','historical','probe','contradiction')),
  PRIMARY KEY (diagnosis_id, attempt_id, knowledge_point_id)
);

CREATE TABLE mastery (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  score numeric(5,4) CHECK (score BETWEEN 0 AND 1),
  evidence_state text NOT NULL DEFAULT 'unknown' CHECK (evidence_state IN ('unknown','estimated','calibrated')),
  attempts integer NOT NULL DEFAULT 0,
  correct integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, knowledge_point_id)
);
CREATE INDEX mastery_user_idx ON mastery(user_id);
CREATE INDEX mastery_kp_score_idx ON mastery(knowledge_point_id, score);

CREATE TABLE mastery_snapshots (
  org_id uuid NOT NULL,
  user_id uuid NOT NULL,
  knowledge_point_id text NOT NULL,
  snapshot_date date NOT NULL,
  score numeric(5,4) CHECK (score BETWEEN 0 AND 1),
  evidence_state text NOT NULL CHECK (evidence_state IN ('unknown','estimated','calibrated')),
  attempts integer NOT NULL,
  correct integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, knowledge_point_id, snapshot_date),
  FOREIGN KEY (org_id, user_id, knowledge_point_id)
    REFERENCES mastery(org_id, user_id, knowledge_point_id) ON DELETE CASCADE
);

CREATE TABLE learning_paths (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id text NOT NULL REFERENCES subjects(id),
  target_kp_id text NOT NULL REFERENCES knowledge_points(id),
  graph_version text,
  algorithm_version text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')),
  created_by text NOT NULL DEFAULT 'system' CHECK (created_by IN ('system','teacher')),
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX paths_user_status_idx ON learning_paths(user_id, status);

CREATE TABLE learning_path_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id uuid NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id),
  lesson_version_id uuid,
  question_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  order_index smallint NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed','skipped')),
  completed_at timestamptz,
  UNIQUE (path_id, knowledge_point_id),
  UNIQUE (path_id, order_index)
);
CREATE INDEX path_items_path_idx ON learning_path_items(path_id, order_index);

-- ========== 内容 ==========
CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('image','audio','video','pdf','html','pptx')),
  storage_key text NOT NULL,
  url text,
  mime_type text,
  size_bytes bigint,
  checksum text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_org_type_idx ON assets(org_id, type);

CREATE TABLE content_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('micro_lesson','interactive_lesson','question_set','audio','worksheet','report_template')),
  title text NOT NULL,
  description text,
  subject_id text REFERENCES subjects(id),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','org','public')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','published','archived')),
  source text NOT NULL DEFAULT 'generated' CHECK (source IN ('generated','curated','imported','teacher')),
  license text,
  version integer NOT NULL DEFAULT 1,
  published_version_id uuid,
  cover_url text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES users(id),
  reviewed_by uuid REFERENCES users(id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_owner_visibility_idx ON content_items(owner_org_id, visibility, status);
CREATE INDEX content_type_idx ON content_items(type);

CREATE TABLE content_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  content_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_item_id, version)
);
CREATE INDEX content_versions_item_idx ON content_versions(content_item_id, version DESC);

CREATE OR REPLACE FUNCTION prevent_content_version_update()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'content_versions are immutable; create a new version';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER content_versions_no_update
  BEFORE UPDATE ON content_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_content_version_update();

ALTER TABLE content_items
  ADD CONSTRAINT content_items_published_version_fk
  FOREIGN KEY (published_version_id) REFERENCES content_versions(id) ON DELETE SET NULL;
CREATE INDEX content_published_version_idx ON content_items(published_version_id);

CREATE TABLE content_knowledge_points (
  content_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  PRIMARY KEY (content_id, knowledge_point_id)
);
CREATE INDEX content_kp_kp_idx ON content_knowledge_points(knowledge_point_id);
CREATE UNIQUE INDEX content_kp_primary_uq ON content_knowledge_points(content_id) WHERE is_primary;

CREATE TABLE lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_item_id uuid NOT NULL UNIQUE REFERENCES content_items(id) ON DELETE CASCADE,
  format text NOT NULL CHECK (format IN ('micro','interactive','video')),
  script jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_sec integer,
  language text NOT NULL DEFAULT 'zh-CN',
  render_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 上游产物 ID（classroomId/runId/结果 URL/warning）统一存 external_refs，本表不设 external_id。

CREATE TABLE lesson_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  order_index smallint NOT NULL,
  type text NOT NULL CHECK (type IN ('text','image','formula','audio','video','quiz','interactive','whiteboard')),
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  UNIQUE (lesson_id, order_index)
);
CREATE INDEX lesson_blocks_lesson_idx ON lesson_blocks(lesson_id, order_index);

CREATE TABLE content_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  content_version_id uuid NOT NULL REFERENCES content_versions(id),
  reviewer_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','changes_requested')),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- org_id 冗余存储 content_items.owner_org_id，便于 RLS 策略；内部运营对公共内容跨 org 审核时使用独立数据库角色放行（12.2）。
CREATE INDEX content_reviews_item_idx ON content_reviews(content_item_id, created_at DESC);

-- ========== 班级 ==========
CREATE TABLE classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  grade smallint NOT NULL CHECK (grade BETWEEN 1 AND 12),
  subject_id text REFERENCES subjects(id),
  academic_year text,
  join_code text UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- grade 为学籍年级（1–12）；knowledge_points.grade 13–14 表示高中选择性必修知识点，可挂接到 grade 12 班级，M5 高中阶段再评估是否放宽本约束。
CREATE INDEX classes_org_status_idx ON classes(org_id, status);

CREATE TABLE class_members (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student','teacher','assistant')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, user_id)
);
CREATE INDEX class_members_user_idx ON class_members(user_id);

CREATE TABLE assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  type text NOT NULL DEFAULT 'practice' CHECK (type IN ('practice','diagnostic','lesson','exam')),
  content_item_id uuid REFERENCES content_items(id),
  content_version_id uuid,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignments_content_version_chk
    CHECK (content_version_id IS NULL OR content_item_id IS NOT NULL)
);
-- 草稿允许只挂 content_item_id；发布事务解析并写入 content_version_id，此后锁定不可变版本，内容再发新版本不影响已布置作业。
CREATE INDEX assignments_class_status_idx ON assignments(class_id, status);
CREATE INDEX assignments_due_idx ON assignments(due_at);

-- 内容版本/归属复合约束：防止引用别的 content_item 的版本，或审核 org 与内容 owner 不一致。
ALTER TABLE content_versions
  ADD CONSTRAINT content_versions_item_id_uq UNIQUE (content_item_id, id);
ALTER TABLE content_items
  ADD CONSTRAINT content_items_id_owner_uq UNIQUE (id, owner_org_id);
ALTER TABLE assignments
  ADD CONSTRAINT assignments_content_version_fk
  FOREIGN KEY (content_item_id, content_version_id)
  REFERENCES content_versions(content_item_id, id);
ALTER TABLE content_reviews
  ADD CONSTRAINT content_reviews_version_fk
  FOREIGN KEY (content_item_id, content_version_id)
  REFERENCES content_versions(content_item_id, id),
  ADD CONSTRAINT content_reviews_item_org_fk
  FOREIGN KEY (content_item_id, org_id)
  REFERENCES content_items(id, owner_org_id);

CREATE TABLE assignment_questions (
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  order_index smallint NOT NULL,
  points numeric(5,2) NOT NULL DEFAULT 1,
  PRIMARY KEY (assignment_id, question_id),
  UNIQUE (assignment_id, order_index)
);

CREATE TABLE submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','submitted','graded','returned')),
  score numeric(5,2),
  score_max numeric(5,2) NOT NULL DEFAULT 100 CHECK (score_max > 0),
  CHECK (score IS NULL OR (score >= 0 AND score <= score_max)),
  submitted_at timestamptz,
  graded_by uuid REFERENCES users(id),
  graded_at timestamptz,
  feedback text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX submissions_student_status_idx ON submissions(student_id, status);

-- ========== 报告 ==========
CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  class_id uuid REFERENCES classes(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('weekly','diagnostic','class','term')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  payload jsonb NOT NULL,
  payload_version text NOT NULL DEFAULT '1.0',
  generated_by text NOT NULL DEFAULT 'system' CHECK (generated_by IN ('system','teacher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (type = 'class' AND class_id IS NOT NULL AND user_id IS NULL)
    OR (type <> 'class' AND user_id IS NOT NULL AND class_id IS NULL)
  )
);
CREATE INDEX reports_user_type_time_idx ON reports(user_id, type, created_at DESC);
CREATE UNIQUE INDEX reports_student_period_uq
  ON reports(org_id, user_id, type, period_start, period_end) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX reports_class_period_uq
  ON reports(org_id, class_id, period_start, period_end) WHERE class_id IS NOT NULL;

-- ========== 商业 ==========
CREATE TABLE plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('user','org')),
  price_cents integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'CNY',
  billing_period text NOT NULL CHECK (billing_period IN ('month','year','once')),
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true
);

INSERT INTO plans(id, name, scope, price_cents, billing_period, features) VALUES
  ('free',     '免费版',   'user', 0,     'month', '{"diagnosis":{"quota":3,"period":"day"},"micro_lesson":false,"parent_report":false}'),
  ('c_pro',    '个人订阅', 'user', 2900,  'month', '{"diagnosis":{"quota":null,"period":"day"},"micro_lesson":true,"parent_report":true}'),
  ('b_seat',   '教师席位', 'org',  0,     'year',  '{"teacher_workbench":true,"lesson_generation":{"quota":20,"period":"day"},"question_generation":{"quota":50,"period":"day"}}'),
  ('b_school', '学校版',   'org',  0,     'year',  '{"teacher_workbench":true,"lesson_generation":{"quota":50,"period":"day"},"question_generation":{"quota":100,"period":"day"},"org_reports":true,"private_deploy":false}');


CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE SET NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  plan_id text NOT NULL REFERENCES plans(id),
  amount_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'CNY',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refunded','canceled')),
  provider text NOT NULL DEFAULT 'wechat' CHECK (provider IN ('wechat','alipay','stripe','manual')),
  provider_ref text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((org_id IS NOT NULL) <> (user_id IS NOT NULL))
);
CREATE INDEX orders_user_idx ON orders(user_id, created_at DESC);
CREATE INDEX orders_org_idx ON orders(org_id, created_at DESC);
CREATE UNIQUE INDEX orders_provider_ref_uq ON orders(provider, provider_ref) WHERE provider_ref IS NOT NULL;

CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES plans(id),
  status text NOT NULL CHECK (status IN ('trialing','active','past_due','canceled')),
  current_period_start timestamptz NOT NULL,
  current_period_end timestamptz NOT NULL,
  provider text NOT NULL DEFAULT 'manual' CHECK (provider IN ('wechat','alipay','stripe','manual')),
  provider_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((org_id IS NOT NULL) <> (user_id IS NOT NULL))
);
CREATE INDEX subscriptions_org_idx ON subscriptions(org_id, status);
CREATE INDEX subscriptions_user_idx ON subscriptions(user_id, status);
CREATE UNIQUE INDEX subscriptions_active_user_uq
  ON subscriptions(user_id) WHERE user_id IS NOT NULL AND status IN ('trialing','active');
CREATE UNIQUE INDEX subscriptions_active_org_uq
  ON subscriptions(org_id) WHERE org_id IS NOT NULL AND status IN ('trialing','active');

CREATE TABLE entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  beneficiary_id uuid GENERATED ALWAYS AS (COALESCE(org_id, user_id)) STORED,
  feature text NOT NULL,
  quota integer,
  used integer NOT NULL DEFAULT 0,
  quota_period text NOT NULL DEFAULT 'month' CHECK (quota_period IN ('day','week','month')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  source text NOT NULL DEFAULT 'plan' CHECK (source IN ('plan','addon','trial','manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((org_id IS NOT NULL) <> (user_id IS NOT NULL))
);
CREATE INDEX entitlements_org_feature_idx ON entitlements(org_id, feature);
CREATE INDEX entitlements_user_feature_idx ON entitlements(user_id, feature);
CREATE UNIQUE INDEX entitlements_beneficiary_period_uq
  ON entitlements(beneficiary_id, feature, period_start, period_end, source);

CREATE TABLE usage_ledger (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  feature text NOT NULL,
  model text,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  cost_micros bigint NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('reserved','settled','released')),  -- 无默认值：预占流程必须显式写 reserved，防止漏写被当作已结算
  idempotency_key text,
  ref_type text,
  ref_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE INDEX usage_org_time_idx ON usage_ledger(org_id, created_at DESC);
CREATE UNIQUE INDEX usage_idempotency_uq
  ON usage_ledger(org_id, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid), feature, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ========== AI ==========
CREATE TABLE ai_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  task text NOT NULL,
  model text NOT NULL,
  model_revision text,
  provider text NOT NULL,
  prompt_version_id uuid,
  prompt_hash text,
  parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider_response_id text,
  retry_count integer NOT NULL DEFAULT 0,
  fallback_chain jsonb NOT NULL DEFAULT '[]'::jsonb,
  cache_hit boolean NOT NULL DEFAULT false,
  input jsonb,
  output jsonb,
  status text NOT NULL CHECK (status IN ('success','error','timeout','blocked')),
  latency_ms integer,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  cost_micros bigint NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_runs_org_time_idx ON ai_runs(org_id, created_at DESC);
CREATE INDEX ai_runs_task_time_idx ON ai_runs(task, created_at DESC);

ALTER TABLE diagnoses
  ADD CONSTRAINT diagnoses_model_run_fk
  FOREIGN KEY (model_run_id) REFERENCES ai_runs(id) ON DELETE SET NULL;

CREATE TABLE prompt_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task text NOT NULL,
  version text NOT NULL,
  template text NOT NULL,
  content_hash text NOT NULL,
  schema jsonb,
  active boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (task, version)
);
CREATE UNIQUE INDEX prompt_versions_one_active_uq ON prompt_versions(task) WHERE active;
ALTER TABLE ai_runs
  ADD CONSTRAINT ai_runs_prompt_version_fk
  FOREIGN KEY (prompt_version_id) REFERENCES prompt_versions(id) ON DELETE SET NULL;

CREATE TABLE eval_datasets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  version text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('student_case','kp_mapping','content')),
  source_manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);
CREATE TABLE eval_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES eval_datasets(id) ON DELETE CASCADE,
  case_payload jsonb NOT NULL,
  ground_truth jsonb NOT NULL,
  rubric_version text NOT NULL,
  reviewer_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id uuid NOT NULL REFERENCES eval_datasets(id),
  algorithm_version text,
  graph_version text,
  prompt_version_id uuid REFERENCES prompt_versions(id),
  model_revision text,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE eval_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES eval_items(id),
  predicted jsonb NOT NULL,
  passed boolean,
  error_analysis jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, item_id)
);

-- ========== 运营 ==========
CREATE TABLE event_log (
  id bigserial PRIMARY KEY,
  org_id uuid,
  user_id uuid,
  event text NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_log_org_time_idx ON event_log(org_id, occurred_at DESC);
CREATE INDEX event_log_event_idx ON event_log(event, occurred_at DESC);
CREATE INDEX event_log_user_time_idx ON event_log(user_id, occurred_at DESC);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  org_id uuid,
  actor_id uuid,
  action text NOT NULL,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_org_time_idx ON audit_log(org_id, created_at DESC);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  type text NOT NULL,
  idempotency_key text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','canceled')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  attempts smallint NOT NULL DEFAULT 0,
  max_attempts smallint NOT NULL DEFAULT 3,
  run_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_status_run_idx ON jobs(status, run_at);
CREATE UNIQUE INDEX jobs_idempotency_uq
  ON jobs(org_id, type, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ========== 学习进度 / 外部引用 ==========
CREATE TABLE lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  content_version_id uuid NOT NULL REFERENCES content_versions(id),
  progress numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  last_position integer,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id, lesson_id, content_version_id)
);
CREATE INDEX lesson_progress_user_idx ON lesson_progress(user_id, updated_at DESC);

CREATE TABLE learning_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  content_version_id uuid NOT NULL REFERENCES content_versions(id),
  client_token_hash text NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  active_seconds integer NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  last_seq bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learning_sessions_user_time_idx ON learning_sessions(user_id, started_at DESC);

CREATE TABLE external_refs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_instance text NOT NULL DEFAULT 'default',
  external_id text NOT NULL,
  url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_instance, external_id)
);
CREATE INDEX external_refs_content_idx ON external_refs(content_item_id);

CREATE TABLE openmaic_owner_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  upstream_base_url text NOT NULL,
  upstream_version text NOT NULL,
  owner_key text NOT NULL,
  auth_mode text NOT NULL CHECK (auth_mode IN ('host_credential','fixed_owner','cookie_isolated')),
  secret_ref text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, upstream_base_url)
);

-- ========== 支付 / 幂等 / 反馈 / 开关 ==========
CREATE TABLE payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES orgs(id) ON DELETE SET NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  processed_at timestamptz,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','failed','ignored')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_event_id)
);

CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed','failed')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id, scope, key)
);
-- 同一 key 但 request_hash 不同必须返回 409 IDEMPOTENCY_KEY_REUSED。
-- 系统任务也必须绑定发起用户/内部执行人，禁止跨 org 共享响应。

CREATE TABLE ai_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_run_id uuid NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN -1 AND 1),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_feedback_run_idx ON ai_feedback(ai_run_id);

CREATE TABLE feature_flags (
  key text PRIMARY KEY,
  description text,
  enabled boolean NOT NULL DEFAULT false,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 迁移末尾补外键（避免建表顺序循环）
ALTER TABLE attempts
  ADD CONSTRAINT attempts_assignment_fk
  FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE SET NULL;
ALTER TABLE learning_path_items
  ADD CONSTRAINT path_items_lesson_version_fk
  FOREIGN KEY (lesson_version_id) REFERENCES content_versions(id) ON DELETE SET NULL;

-- 触发器
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['orgs','users','student_credentials','memberships','guardian_links','knowledge_points','misconceptions','questions','mastery','learning_paths','content_items','lessons','classes','assignments','submissions','subscriptions','orders','entitlements','lesson_progress','learning_sessions','openmaic_owner_bindings','feature_flags']
  LOOP
    EXECUTE format('CREATE TRIGGER %I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;