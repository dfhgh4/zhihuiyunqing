-- 教材正文解析：章节结构、文本切片、知识点映射。
-- 仅内部/内容服务可读正文切片；结构与非人工确认的映射可读给运行时。

BEGIN;

CREATE TABLE textbook_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  textbook_edition_id uuid NOT NULL REFERENCES textbook_editions(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES textbook_sections(id) ON DELETE CASCADE,
  section_key text NOT NULL,
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 3),
  number text,
  title text NOT NULL,
  page_start integer CHECK (page_start IS NULL OR page_start > 0),
  page_end integer CHECK (page_end IS NULL OR page_end > 0),
  pdf_page_start integer CHECK (pdf_page_start IS NULL OR pdf_page_start > 0),
  pdf_page_end integer CHECK (pdf_page_end IS NULL OR pdf_page_end > 0),
  order_index integer NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT textbook_sections_range_check CHECK (
    page_start IS NULL OR page_end IS NULL OR page_end >= page_start
  ),
  CONSTRAINT textbook_sections_pdf_range_check CHECK (
    pdf_page_start IS NULL OR pdf_page_end IS NULL OR pdf_page_end >= pdf_page_start
  ),
  CONSTRAINT textbook_sections_key_uq UNIQUE (textbook_edition_id, section_key)
);

CREATE INDEX textbook_sections_edition_idx
  ON textbook_sections(textbook_edition_id, order_index);
CREATE INDEX textbook_sections_parent_idx
  ON textbook_sections(parent_id);

CREATE TRIGGER textbook_sections_updated_at
  BEFORE UPDATE ON textbook_sections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE content_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  textbook_edition_id uuid NOT NULL REFERENCES textbook_editions(id) ON DELETE CASCADE,
  section_id uuid NOT NULL REFERENCES textbook_sections(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  heading_path text,
  page_start integer CHECK (page_start IS NULL OR page_start > 0),
  page_end integer CHECK (page_end IS NULL OR page_end > 0),
  content text NOT NULL,
  content_hash text NOT NULL,
  char_count integer NOT NULL CHECK (char_count > 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_chunks_index_uq UNIQUE (section_id, chunk_index)
);

CREATE INDEX content_chunks_edition_idx
  ON content_chunks(textbook_edition_id);
CREATE INDEX content_chunks_section_idx
  ON content_chunks(section_id, chunk_index);

CREATE TABLE kp_textbook_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  section_id uuid NOT NULL REFERENCES textbook_sections(id) ON DELETE CASCADE,
  textbook_edition_id uuid NOT NULL REFERENCES textbook_editions(id) ON DELETE CASCADE,
  confidence numeric(3, 2) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  method text NOT NULL CHECK (method IN ('rule_exact', 'rule_hierarchical', 'rule_fuzzy', 'manual')),
  verified boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kp_textbook_mappings_uq UNIQUE (knowledge_point_id, section_id),
  CONSTRAINT kp_textbook_mappings_verified_check CHECK (
    verified = false OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)
  )
);

CREATE INDEX kp_textbook_mappings_kp_idx
  ON kp_textbook_mappings(knowledge_point_id);
CREATE INDEX kp_textbook_mappings_section_idx
  ON kp_textbook_mappings(section_id);
CREATE INDEX kp_textbook_mappings_edition_idx
  ON kp_textbook_mappings(textbook_edition_id, verified);

CREATE TRIGGER kp_textbook_mappings_updated_at
  BEFORE UPDATE ON kp_textbook_mappings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE textbook_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE kp_textbook_mappings ENABLE ROW LEVEL SECURITY;

COMMIT;
