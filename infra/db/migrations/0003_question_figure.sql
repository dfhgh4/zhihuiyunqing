-- ============================================================================
-- 0003：题目配图
-- 上游 taxonomy 的 figure 字段是内联 SVG；练习页直接渲染，不再排除带图题。
-- ============================================================================

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS figure_svg text;

COMMENT ON COLUMN questions.figure_svg IS '题目配图（内联 SVG，来自上游 taxonomy.figure）';
