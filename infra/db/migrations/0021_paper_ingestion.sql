-- 试卷导入与题目生产（ZhiTi 能力 Web 化）：
-- 一次导入项目 -> 切题区域 -> AI 识别草稿 -> 校对发布为题目。
-- 导出任务单独落 paper_exports，产物仍走 assets 表。

BEGIN;

CREATE TABLE paper_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  subject_id text NOT NULL REFERENCES subjects(id),
  grade smallint NOT NULL CHECK (grade >= 1 AND grade <= 14),
  title text NOT NULL,
  source_type text NOT NULL DEFAULT 'pdf'
    CHECK (source_type IN ('pdf', 'image', 'docx')),
  original_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  page_count integer NOT NULL DEFAULT 0 CHECK (page_count >= 0),
  target_visibility text NOT NULL DEFAULT 'org'
    CHECK (target_visibility IN ('platform', 'org')),
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded', 'cropping', 'recognizing', 'reviewing', 'completed', 'archived')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX paper_imports_org_time_idx
  ON paper_imports(org_id, created_at DESC);
CREATE INDEX paper_imports_status_idx
  ON paper_imports(org_id, status);

CREATE TABLE question_regions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES paper_imports(id) ON DELETE CASCADE,
  page_start integer NOT NULL CHECK (page_start >= 1),
  page_end integer NOT NULL CHECK (page_end >= page_start),
  rects jsonb NOT NULL DEFAULT '[]'::jsonb,
  crop_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  answer_crop_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  sort_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'cropped'
    CHECK (status IN ('cropped', 'queued', 'recognizing', 'recognized', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX question_regions_import_idx
  ON question_regions(import_id, sort_order);

CREATE TABLE question_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id uuid NOT NULL UNIQUE REFERENCES question_regions(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  question_id uuid REFERENCES questions(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_output text,
  model text,
  prompt_version_id uuid REFERENCES prompt_versions(id) ON DELETE SET NULL,
  confidence numeric(3, 2) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'failed', 'published', 'rejected')),
  review_note text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX question_drafts_org_status_idx
  ON question_drafts(org_id, status);

CREATE TABLE question_assets (
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  role text NOT NULL
    CHECK (role IN ('stem_figure', 'option_figure', 'answer_figure', 'solution_figure')),
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (question_id, asset_id, role)
);

CREATE INDEX question_assets_question_idx
  ON question_assets(question_id, role, sort_order);

CREATE TABLE paper_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  title text NOT NULL,
  format text NOT NULL CHECK (format IN ('pdf', 'docx', 'pptx', 'zip')),
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  result_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  error text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX paper_exports_org_time_idx
  ON paper_exports(org_id, created_at DESC);

ALTER TABLE paper_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_exports ENABLE ROW LEVEL SECURITY;

-- 导出产物可能是 docx/zip，扩展 assets 类型白名单。
ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_type_check;
ALTER TABLE assets ADD CONSTRAINT assets_type_check
  CHECK (type = ANY (ARRAY['image'::text, 'audio'::text, 'video'::text, 'pdf'::text, 'html'::text, 'pptx'::text, 'docx'::text, 'zip'::text]));

COMMIT;
