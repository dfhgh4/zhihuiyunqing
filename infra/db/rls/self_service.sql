-- ============================================================================
-- 自助注销账号（幂等）
--
-- 与机构管理员删除用户（user_lifecycle.sql）的区别：
-- - 只能删除当前登录用户本人；
-- - 额外检查“是否是某个非个人机构的唯一所有者”，避免机构失去所有 owner；
-- - 删除后清理没有其他成员的个人工作区。
-- ============================================================================

-- 邮箱唯一性检查：普通用户受 RLS 限制看不到其他账号，需 SECURITY DEFINER 只返回布尔值。
CREATE OR REPLACE FUNCTION app_email_in_use(p_email text, p_exclude_user uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM users u
     WHERE lower(u.email) = lower(p_email)
       AND u.deleted_at IS NULL
       AND (p_exclude_user IS NULL OR u.id <> p_exclude_user)
  );
$$;

REVOKE ALL ON FUNCTION app_email_in_use(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_email_in_use(text, uuid) TO app_runtime;

-- 修改本人邮箱：email 列没有直接 UPDATE 权限，只能经此函数写入。
CREATE OR REPLACE FUNCTION app_change_user_email(p_user uuid, p_email text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(p_email));
BEGIN
  IF p_user IS DISTINCT FROM app_current_user_id() THEN
    RAISE EXCEPTION '只能修改自己的邮箱' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION '邮箱格式不正确' USING ERRCODE = '22023';
  END IF;
  IF app_email_in_use(v_email, p_user) THEN
    RAISE EXCEPTION '该邮箱已被其他账号使用' USING ERRCODE = '23505';
  END IF;

  UPDATE users SET email = v_email, updated_at = now() WHERE id = p_user;
  RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION app_change_user_email(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_change_user_email(uuid, text) TO app_runtime;

CREATE OR REPLACE FUNCTION app_self_delete_blockers()
RETURNS TABLE(
  question_count integer,
  content_item_count integer,
  content_version_count integer,
  content_review_count integer,
  assignment_count integer,
  solo_owned_org_count integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid := app_current_user_id();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION '请先登录' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT
    (SELECT count(*)::int FROM questions q WHERE q.creator_user_id = v_user),
    (SELECT count(*)::int FROM content_items ci WHERE ci.created_by = v_user),
    (SELECT count(*)::int FROM content_versions cv WHERE cv.created_by = v_user),
    (SELECT count(*)::int FROM content_reviews cr WHERE cr.reviewer_id = v_user),
    (SELECT count(*)::int FROM assignments a WHERE a.created_by = v_user),
    (SELECT count(*)::int
       FROM memberships m
       JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = v_user
        AND m.role = 'owner'
        AND m.status = 'active'
        AND o.type <> 'personal'
        AND NOT EXISTS (
          SELECT 1 FROM memberships m2
           WHERE m2.org_id = m.org_id
             AND m2.user_id <> v_user
             AND m2.role = 'owner'
             AND m2.status = 'active'
        ));
END;
$$;

REVOKE ALL ON FUNCTION app_self_delete_blockers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_self_delete_blockers() TO app_runtime;

CREATE OR REPLACE FUNCTION app_self_delete_user()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid := app_current_user_id();
  v_count integer;
  v_personal_orgs uuid[];
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION '请先登录' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_count FROM questions q WHERE q.creator_user_id = v_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '你创建了 % 道题目，请先转移或归档后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_items ci WHERE ci.created_by = v_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '你创建了 % 个内容，请先转移或删除后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_versions cv WHERE cv.created_by = v_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '你创建了 % 个内容版本，请先处理后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM content_reviews cr WHERE cr.reviewer_id = v_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '你有 % 条内容审核记录，请先处理后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count FROM assignments a WHERE a.created_by = v_user;
  IF v_count > 0 THEN
    RAISE EXCEPTION '你创建了 % 个作业，请先转移或归档后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_count
    FROM memberships m
    JOIN orgs o ON o.id = m.org_id
   WHERE m.user_id = v_user
     AND m.role = 'owner'
     AND m.status = 'active'
     AND o.type <> 'personal'
     AND NOT EXISTS (
       SELECT 1 FROM memberships m2
        WHERE m2.org_id = m.org_id
          AND m2.user_id <> v_user
          AND m2.role = 'owner'
          AND m2.status = 'active'
     );
  IF v_count > 0 THEN
    RAISE EXCEPTION '你仍是 % 个机构的唯一所有者，请先移交所有权后再注销', v_count
      USING ERRCODE = '23514';
  END IF;

  -- 只清理没有其他成员的个人工作区，避免误删共享机构。
  SELECT array_agg(DISTINCT m.org_id) INTO v_personal_orgs
    FROM memberships m
    JOIN orgs o ON o.id = m.org_id
   WHERE m.user_id = v_user
     AND o.type = 'personal'
     AND NOT EXISTS (
       SELECT 1 FROM memberships m2
        WHERE m2.org_id = m.org_id
          AND m2.user_id <> v_user
     );

  -- 系统级/跨机构引用：保留记录并清空操作人。
  UPDATE questions SET verified_by = NULL, updated_at = now() WHERE verified_by = v_user;
  UPDATE misconceptions SET verified_by = NULL WHERE verified_by = v_user;
  UPDATE prompt_versions SET created_by = NULL WHERE created_by = v_user;
  UPDATE submissions SET graded_by = NULL WHERE graded_by = v_user;
  UPDATE jobs SET created_by = NULL WHERE created_by = v_user;
  UPDATE usage_ledger SET user_id = NULL WHERE user_id = v_user;
  UPDATE ai_runs SET user_id = NULL WHERE user_id = v_user;

  -- 邀请与同意记录属于账号个人数据，直接删除。
  DELETE FROM invitations WHERE invited_by = v_user;
  DELETE FROM consents WHERE user_id = v_user OR subject_user_id = v_user;

  -- 其余学习数据、会话、成员关系与权益由外键级联清理。
  DELETE FROM users WHERE id = v_user;

  IF v_personal_orgs IS NOT NULL THEN
    DELETE FROM orgs o
     WHERE o.id = ANY(v_personal_orgs)
       AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = o.id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION app_self_delete_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_self_delete_user() TO app_runtime;
