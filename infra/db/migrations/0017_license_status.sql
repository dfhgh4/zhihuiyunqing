-- 许可双门禁（PRD §14）：审核状态与授权状态分开存储；
-- 发布和练习取题都必须通过授权状态检查。

BEGIN;

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS license_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_license_status_check;
ALTER TABLE questions ADD CONSTRAINT questions_license_status_check
  CHECK (license_status IN ('unknown', 'valid', 'noncommercial', 'invalid'));

UPDATE questions
SET license_status = CASE
  WHEN source = 'taxonomy' THEN 'noncommercial'
  WHEN source IN ('imported', 'teacher', 'manual') THEN 'valid'
  ELSE 'unknown'
END
WHERE license_status = 'unknown';

ALTER TABLE content_items
  ADD COLUMN IF NOT EXISTS license_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE content_items DROP CONSTRAINT IF EXISTS content_items_license_status_check;
ALTER TABLE content_items ADD CONSTRAINT content_items_license_status_check
  CHECK (license_status IN ('unknown', 'valid', 'noncommercial', 'invalid'));

UPDATE content_items
SET license_status = CASE
  WHEN source IN ('teacher', 'ai', 'openmaic') THEN 'valid'
  ELSE 'unknown'
END
WHERE license_status = 'unknown';

COMMIT;
