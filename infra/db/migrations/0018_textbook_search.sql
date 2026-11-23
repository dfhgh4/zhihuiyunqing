-- 教材检索基线（R2-3）：中文关键词走 trigram 索引；
-- 后续接入 embedding 时保留同一 API 的降级路径。

BEGIN;

CREATE INDEX IF NOT EXISTS content_chunks_content_trgm_idx
  ON content_chunks USING gin (content gin_trgm_ops);

COMMIT;
