-- ============================================================================
-- M1 策略补丁
-- 1. 允许对平台题库（含 draft）写入 attempt；题面可见性仍由内容服务控制。
-- 2. 不改变跨租户读取隔离。
-- ============================================================================

CREATE OR REPLACE FUNCTION app_can_attempt_question(p_question uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM questions q
    WHERE q.id = p_question
      AND (
        q.visibility = 'platform'
        OR (q.owner_org_id = app_current_org_id() AND q.visibility IN ('org', 'private'))
        OR (q.visibility = 'private' AND q.creator_user_id = app_current_user_id())
      )
  )
$$;

GRANT EXECUTE ON FUNCTION app_can_attempt_question(uuid) TO app_runtime;

DROP POLICY IF EXISTS rls_attempts_insert ON attempts;
CREATE POLICY rls_attempts_insert ON attempts
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_attempt_question(question_id)
  );

-- ----------------------------------------------------------------------------
-- 批注：独立表，本人读写；非 private 批注允许可访问该学生的角色读取。
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_can_annotate_attempt(p_attempt uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM attempts a
    WHERE a.id = p_attempt
      AND a.org_id = app_current_org_id()
      AND a.user_id = app_current_user_id()
  )
$$;

GRANT EXECUTE ON FUNCTION app_can_annotate_attempt(uuid) TO app_runtime;

ALTER TABLE attempt_annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt_annotations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_attempt_annotations_select ON attempt_annotations;
-- 注意：这里不能加 deleted_at IS NULL。PostgreSQL 在 UPDATE 时会把 SELECT 策略
-- 应用到新行上，加了软删除过滤会导致“删除批注”本身违反 RLS。
-- 已删除批注由查询层（listAttemptAnnotations / 诊断证据链）统一过滤。
CREATE POLICY rls_attempt_annotations_select ON attempt_annotations
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (
      user_id = app_current_user_id()
      OR (
        visibility <> 'private'
        AND EXISTS (
          SELECT 1
          FROM attempts a
          WHERE a.id = attempt_annotations.attempt_id
            AND app_can_access_student(a.user_id)
        )
      )
    )
  );

DROP POLICY IF EXISTS rls_attempt_annotations_insert ON attempt_annotations;
CREATE POLICY rls_attempt_annotations_insert ON attempt_annotations
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_annotate_attempt(attempt_id)
  );

DROP POLICY IF EXISTS rls_attempt_annotations_update ON attempt_annotations;
CREATE POLICY rls_attempt_annotations_update ON attempt_annotations
  FOR UPDATE TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND deleted_at IS NULL
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
  );

GRANT SELECT, INSERT, UPDATE ON attempt_annotations TO app_runtime;
