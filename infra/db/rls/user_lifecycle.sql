-- ============================================================================
-- 用户删除（机构管理员）
--
-- 目标：删除账号前保护教学资产，并把不可级联的系统引用置空。
-- 依赖：gate0_rls.sql、m1_policies.sql、m4_policies.sql。
-- ============================================================================

CREATE OR REPLACE FUNCTION app_user_delete_blockers(p_user uuid)
RETURNS TABLE(
  question_count integer,
  content_item_count integer,
  content_version_count integer,
  content_review_count integer,
  assignment_count integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := app_current_org_id();
BEGIN
  IF NOT app_is_org_admin() THEN
    RAISE EXCEPTION '只有机构管理员可以删除用户' USING ERRCODE = '42501';
  END IF;
  IF p_user = app_current_user_id() THEN
    RAISE EXCEPTION '不能删除自己' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id = p_user AND m.org_id = v_org
  ) THEN
    RAISE EXCEPTION '用户不属于当前机构' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY SELECT
    (SELECT count(*)::int FROM questions q WHERE q.creator_user_id = p_user),
    (SELECT count(*)::int FROM content_items ci WHERE ci.created_by = p_user),
    (SELECT count(*)::int FROM content_versions cv WHERE cv.created_by = p_user),
    (SELECT count(*)::int FROM content_reviews cr WHERE cr.reviewer_id = p_user),
    (SELECT count(*)::int FROM assignments a WHERE a.created_by = p_user);
END;
$$;

REVOKE ALL ON FUNCTION app_user_delete_blockers(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_user_delete_blockers(uuid) TO app_runtime;

CREATE OR REPLACE FUNCTION app_delete_user(p_user uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := app_current_org_id();
  v_count integer;
BEGIN
  IF NOT app_is_org_admin() THEN
    RAISE EXCEPTION '只有机构管理员可以删除用户' USING ERRCODE = '42501';
  END IF;
  IF p_user = app_current_user_id() THEN
    RAISE EXCEPTION '不能删除自己' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships m WHERE m.user_id = p_user AND m.org_id = v_org
  ) THEN
    RAISE EXCEPTION '用户不属于当前机构' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_count FROM questions q WHERE q.creator_user_id = p_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '该用户创建了 % 道题目，请先转移或归档后再删除', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_items ci WHERE ci.created_by = p_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '该用户创建了 % 个内容，请先转移或删除后再删除', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_versions cv WHERE cv.created_by = p_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '该用户创建了 % 个内容版本，请先处理后再删除', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_reviews cr WHERE cr.reviewer_id = p_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '该用户有 % 条内容审核记录，请先处理后再删除', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM assignments a WHERE a.created_by = p_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '该用户创建了 % 个作业，请先转移或归档后再删除', v_count
      USING ERRCODE = '23514';
  END IF;

  -- 系统级/跨机构引用：保留记录并清空操作人。
  UPDATE questions SET verified_by = NULL, updated_at = now() WHERE verified_by = p_user;
  UPDATE misconceptions SET verified_by = NULL WHERE verified_by = p_user;
  UPDATE prompt_versions SET created_by = NULL WHERE created_by = p_user;
  UPDATE submissions SET graded_by = NULL WHERE graded_by = p_user;
  UPDATE jobs SET created_by = NULL WHERE created_by = p_user;
  UPDATE usage_ledger SET user_id = NULL WHERE user_id = p_user;
  UPDATE ai_runs SET user_id = NULL WHERE user_id = p_user;

  -- 邀请与同意记录属于账号个人数据，直接删除。
  DELETE FROM invitations WHERE invited_by = p_user;
  DELETE FROM consents WHERE user_id = p_user OR subject_user_id = p_user;

  -- 其余学习数据、会话、成员关系与权益由外键级联清理。
  DELETE FROM users WHERE id = p_user;
END;
$$;

REVOKE ALL ON FUNCTION app_delete_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_delete_user(uuid) TO app_runtime;
