-- ============================================================================
-- M2-4 内容来源扩展
-- 原有约束只允许 generated/curated/imported/teacher；补充 AI、上游导入与
-- OpenMAIC 生成来源，便于审核队列按来源筛选与追溯。
-- ============================================================================

ALTER TABLE content_items DROP CONSTRAINT IF EXISTS content_items_source_check;
ALTER TABLE content_items
  ADD CONSTRAINT content_items_source_check
  CHECK (source IN ('generated', 'curated', 'imported', 'teacher', 'ai', 'upstream', 'openmaic'));
