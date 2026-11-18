-- ============================================================================
-- M3-1 跨租户复合外键
--
-- 目标：机构/班级/作业/提交/答题/班级报告在数据库层保证同 org，
-- 不能只依赖应用过滤或 RLS。RLS 仍是第二道防线。
--
-- 说明：
-- - classes/assignments 增加 (org_id, id) 唯一键，供子表复合外键引用。
-- - attempts.assignment_id 可空；删除作业时只把 assignment_id 置空，
--   不能把 org_id 一起置空，因此使用 PostgreSQL 15+ 的
--   ON DELETE SET NULL (assignment_id) 列级语法。
-- - 迁移可重复执行：已存在的约束/索引会跳过。
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'classes'::regclass AND conname = 'classes_org_id_id_uq'
  ) THEN
    ALTER TABLE classes
      ADD CONSTRAINT classes_org_id_id_uq UNIQUE (org_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'assignments'::regclass AND conname = 'assignments_org_id_id_uq'
  ) THEN
    ALTER TABLE assignments
      ADD CONSTRAINT assignments_org_id_id_uq UNIQUE (org_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'assignments'::regclass AND conname = 'assignments_class_org_fk'
  ) THEN
    ALTER TABLE assignments
      ADD CONSTRAINT assignments_class_org_fk
      FOREIGN KEY (org_id, class_id) REFERENCES classes(org_id, id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'submissions'::regclass AND conname = 'submissions_assignment_org_fk'
  ) THEN
    ALTER TABLE submissions
      ADD CONSTRAINT submissions_assignment_org_fk
      FOREIGN KEY (org_id, assignment_id) REFERENCES assignments(org_id, id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'attempts'::regclass AND conname = 'attempts_assignment_org_fk'
  ) THEN
    ALTER TABLE attempts
      ADD CONSTRAINT attempts_assignment_org_fk
      FOREIGN KEY (org_id, assignment_id) REFERENCES assignments(org_id, id)
      ON DELETE SET NULL (assignment_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'reports'::regclass AND conname = 'reports_class_org_fk'
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_class_org_fk
      FOREIGN KEY (org_id, class_id) REFERENCES classes(org_id, id)
      ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS assignments_org_class_idx
  ON assignments(org_id, class_id);
CREATE INDEX IF NOT EXISTS submissions_org_assignment_idx
  ON submissions(org_id, assignment_id);
CREATE INDEX IF NOT EXISTS attempts_org_assignment_idx
  ON attempts(org_id, assignment_id)
  WHERE assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reports_org_class_idx
  ON reports(org_id, class_id)
  WHERE class_id IS NOT NULL;
