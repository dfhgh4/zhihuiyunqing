-- 三级提示（PRAC-002）：题目可配置概念提示与步骤提示；
-- 第三级完整解析沿用 solution，只在作答后展示。

BEGIN;

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS hints jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMIT;
