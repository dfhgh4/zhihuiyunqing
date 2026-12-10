-- 学生学习年级：首次登录选择后，用于默认匹配教材、题库与练习内容。
-- 1-6 小学，7-9 初中，10-12 高中；NULL 表示尚未设置。

BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS grade_level smallint;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_grade_level_check;
ALTER TABLE users ADD CONSTRAINT users_grade_level_check
  CHECK (grade_level IS NULL OR (grade_level >= 1 AND grade_level <= 12));

COMMIT;
