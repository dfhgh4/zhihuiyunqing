-- ============================================================================
-- M3-1 机构/班级 RLS 收紧与审计上下文
--
-- 目标：
--   1. 教师只能看到自己任教的班级；学生只能看到自己所在班级。
--   2. 班级成员名单只对管理员、该班教师和本人可见，避免学生互看。
--   3. 用户资料不再对“同机构所有员工”开放，只对管理员、同班教师、
--      已授权家长/学生开放。
--   4. 统一审计入口：org_id / actor_id 从会话上下文读取，禁止无上下文写入。
--
-- 依赖：gate0_rls.sql、m2_policies.sql（app_is_guardian_for）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 班级可见性：管理员看本机构全部；教师/学生只看自己所在班级。
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_classes_select ON classes;
CREATE POLICY rls_classes_select ON classes
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (app_is_org_admin() OR app_is_class_member(id))
  );

-- ----------------------------------------------------------------------------
-- 班级成员：管理员看本机构全部；班级教师看本班名单；学生只看自己那条。
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_class_members_select ON class_members;
CREATE POLICY rls_class_members_select ON class_members
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1
      FROM classes c
      WHERE c.id = class_members.class_id
        AND c.org_id = app_current_org_id()
        AND (
          app_is_org_admin()
          OR app_is_class_teacher(class_members.class_id)
          OR class_members.user_id = app_current_user_id()
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 用户资料：本人、管理员（本机构成员）、同班教师、已授权家长/学生。
-- 不再允许“任意 staff 查看同机构所有用户”。
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_users_select ON users;
CREATE POLICY rls_users_select ON users
  FOR SELECT TO app_runtime
  USING (
    id = app_current_user_id()
    OR (app_is_org_admin() AND app_is_org_member_of(id))
    OR app_is_teacher_of(id)
    OR app_is_guardian_of(id)
    OR app_is_guardian_for(id)
  );

-- ----------------------------------------------------------------------------
-- 掌握度快照：机构学生做作业时也要能写自己的快照（个人空间里 owner 属于 staff，
-- 机构空间里 student 不是 staff，需要显式允许本人写入）。
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_mastery_snapshots_write ON mastery_snapshots;
CREATE POLICY rls_mastery_snapshots_write ON mastery_snapshots
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

-- ----------------------------------------------------------------------------
-- 家长授权审计：接受邀请 / 撤回授权由 SECURITY DEFINER 函数完成，
-- 应用层拿不到行级写入点，用触发器统一记录。
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_audit_guardian_link()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO audit_log (org_id, actor_id, action, target_type, target_id, after)
    VALUES (
      COALESCE(NEW.org_id, app_current_org_id()),
      app_current_user_id(),
      'guardian.link_created',
      'guardian_link',
      NEW.id::text,
      jsonb_build_object(
        'student', NEW.student_user_id,
        'guardian', NEW.guardian_user_id,
        'status', NEW.status
      )
    );
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO audit_log (org_id, actor_id, action, target_type, target_id, before, after)
    VALUES (
      COALESCE(NEW.org_id, app_current_org_id()),
      app_current_user_id(),
      CASE
        WHEN NEW.status = 'revoked' THEN 'guardian.link_revoked'
        ELSE 'guardian.link_updated'
      END,
      'guardian_link',
      NEW.id::text,
      jsonb_build_object('status', OLD.status),
      jsonb_build_object('status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_audit_guardian_link() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_audit_guardian_link ON guardian_links;
CREATE TRIGGER trg_audit_guardian_link
  AFTER INSERT OR UPDATE OF status ON guardian_links
  FOR EACH ROW EXECUTE FUNCTION app_audit_guardian_link();

-- ----------------------------------------------------------------------------
-- 审计上下文：只允许带 org/user 上下文写入；org/actor 不接受调用方传入。
-- 只授予 app_runtime 执行，不开放 audit_log 直接 INSERT。
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_write_audit(
  p_action text,
  p_target_type text DEFAULT NULL,
  p_target_id text DEFAULT NULL,
  p_before jsonb DEFAULT NULL,
  p_after jsonb DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id bigint;
BEGIN
  IF app_current_org_id() IS NULL OR app_current_user_id() IS NULL THEN
    RAISE EXCEPTION 'AUDIT_CONTEXT_REQUIRED';
  END IF;

  INSERT INTO audit_log (org_id, actor_id, action, target_type, target_id, before, after)
  VALUES (
    app_current_org_id(),
    app_current_user_id(),
    p_action,
    p_target_type,
    p_target_id,
    p_before,
    p_after
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION app_write_audit(text, text, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_write_audit(text, text, text, jsonb, jsonb) TO app_runtime;
