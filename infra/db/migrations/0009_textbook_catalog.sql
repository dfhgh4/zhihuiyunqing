-- 教材目录：本地 K12 教材库索引（每份 PDF 一条记录）。
-- 只登记元数据，不解析正文；正文切片留给后续 RAG 阶段。
-- 平台教材 owner_org_id 为空、visibility=platform；机构私有教材预留 org/private。

BEGIN;

CREATE TABLE textbook_editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  visibility text NOT NULL DEFAULT 'platform',
  stage text NOT NULL CHECK (stage IN ('小学', '初中', '高中')),
  subject text NOT NULL,
  subject_detail text,
  edition text,
  grade text,
  grade_level smallint CHECK (grade_level BETWEEN 1 AND 12),
  semester text CHECK (semester IN ('上', '下', '全')),
  volume text,
  curriculum text,
  audience text NOT NULL DEFAULT '普通'
    CHECK (audience IN ('普通', '盲校', '聋校')),
  title text NOT NULL,
  relative_path text NOT NULL,
  file_name text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  page_count integer CHECK (page_count IS NULL OR page_count > 0),
  source text NOT NULL DEFAULT 'local-library',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT textbook_editions_path_uq UNIQUE (relative_path),
  CONSTRAINT textbook_editions_visibility_check CHECK (
    visibility IN ('platform', 'org', 'private')
    AND (
      (visibility = 'platform' AND owner_org_id IS NULL)
      OR (visibility IN ('org', 'private') AND owner_org_id IS NOT NULL)
    )
  )
);

CREATE INDEX textbook_editions_stage_subject_idx
  ON textbook_editions(stage, subject);
CREATE INDEX textbook_editions_edition_idx
  ON textbook_editions(edition);
CREATE INDEX textbook_editions_grade_idx
  ON textbook_editions(grade_level, semester);
CREATE INDEX textbook_editions_sha256_idx
  ON textbook_editions(sha256);

CREATE TRIGGER textbook_editions_updated_at
  BEFORE UPDATE ON textbook_editions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE textbook_editions ENABLE ROW LEVEL SECURITY;

COMMIT;
