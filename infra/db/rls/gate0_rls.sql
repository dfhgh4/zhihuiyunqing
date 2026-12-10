-- ============================================================================
-- K12 诊断驱动学习与教学引擎 — Gate 0 RLS 策略
-- 文件: infra/db/rls/gate0_rls.sql
-- 版本: v1.0 (对应 DEVELOPMENT-PLAN v2.2.3)
-- 适用: PostgreSQL 16+ / Gate 0 验证环境
-- ============================================================================
--
-- 前置条件
--   1. 已执行全部 schema migration（本脚本按完整表结构编写）。
--   2. 以 schema owner 或 superuser 执行；helper 函数需要 SECURITY DEFINER。
--   3. 应用连接角色不是表 owner；推荐：
--        app_runtime  普通应用角色，受 RLS 约束
--        app_internal 内部运营/服务角色，BYPASSRLS
--   4. 每个事务必须设置：
--        SET LOCAL app.org_id   = '<org uuid>';
--        SET LOCAL app.user_id  = '<user uuid>';
--        SET LOCAL app.user_role= 'student|teacher|admin|owner|parent|content_editor';
--      连接池场景用 set_config('app.org_id', ..., true)。
--
-- 重要设计说明
--   * 本脚本只 ENABLE ROW LEVEL SECURITY，不 FORCE。表 owner（迁移角色）
--     仍可绕过 RLS，供 SECURITY DEFINER helper 做权限判断；app_runtime
--     不是 owner，仍受策略约束。
--   * 如果必须 FORCE RLS，请把 helper 函数 owner 改为 app_internal
--     （BYPASSRLS），否则 helper 查询会递归/被拒绝。
--   * RLS 不能隐藏列；password_hash/activation_token_hash 需要用列级权限
--     或安全视图处理（见文末 student_credentials 说明）。
--   * 本脚本是 Gate 0 基线，不替代真实迁移测试、契约测试和渗透测试。
-- ============================================================================

\set ON_ERROR_STOP on

-- ----------------------------------------------------------------------------
-- 0. 角色（如已由 IaC 创建，可跳过本段）
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    EXECUTE 'CREATE ROLE app_runtime NOLOGIN';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_internal') THEN
    EXECUTE 'CREATE ROLE app_internal NOLOGIN BYPASSRLS';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_runtime, app_internal;

-- ----------------------------------------------------------------------------
-- 1. Schema 前置检查：缺表时直接失败，避免“只启用了一半 RLS”
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(x.t, ', ' ORDER BY x.t)
    INTO v_missing
  FROM unnest(ARRAY[
    'orgs','users','student_credentials','otp_challenges','memberships','sessions',
    'invitations','guardian_links','consents','subjects','knowledge_points',
    'prerequisite_edges','misconceptions','curriculum_standards','kp_standards',
    'questions','question_knowledge_points','attempts','diagnoses','diagnosis_attempts',
    'mastery','mastery_snapshots','learning_paths','learning_path_items','assets',
    'content_items','content_versions','content_knowledge_points','lessons','lesson_blocks',
    'content_reviews','classes','class_members','assignments','assignment_questions',
    'submissions','reports','plans','orders','subscriptions','entitlements','usage_ledger',
    'ai_runs','prompt_versions','eval_datasets','eval_items','eval_runs','eval_results',
    'event_log','audit_log','jobs','lesson_progress','learning_sessions','interactive_events','external_refs',
    'openmaic_owner_bindings','payment_events','idempotency_keys','ai_feedback','feature_flags',
    'textbook_editions','textbook_sections','content_chunks','kp_textbook_mappings',
    'notifications','review_tasks','diagnostic_sessions','diagnostic_session_items','content_version_transitions'
  ]) AS x(t)
  WHERE to_regclass('public.' || x.t) IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Gate 0 RLS 前置检查失败，缺少表: %', v_missing;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. 会话上下文 helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_org_id()
RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.org_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_current_user_id()
RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_current_role()
RETURNS text
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_role', true), '')
$$;

CREATE OR REPLACE FUNCTION app_is_internal()
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  -- 用 session_user 而不是 current_user：SECURITY DEFINER 函数内 current_user
  -- 会变成函数 owner（k12），导致所有调用方都被误判为内部角色。
  SELECT session_user = 'app_internal'
      OR pg_has_role(session_user, 'app_internal', 'MEMBER')
$$;

-- ----------------------------------------------------------------------------
-- 3. 成员/角色 helper（SECURITY DEFINER；由迁移 owner 执行，绕过 RLS）
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_is_org_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
  )
$$;

CREATE OR REPLACE FUNCTION app_is_org_member_of(p_user uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = p_user
      AND m.status = 'active'
  )
$$;

CREATE OR REPLACE FUNCTION app_is_member_of_org(p_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = p_org
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
  )
$$;

CREATE OR REPLACE FUNCTION app_is_org_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
      AND m.role IN ('owner','admin')
  )
$$;

CREATE OR REPLACE FUNCTION app_is_content_editor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
      AND m.role IN ('owner','admin','content_editor')
  )
$$;

CREATE OR REPLACE FUNCTION app_is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
      AND m.role IN ('owner','admin','teacher','content_editor')
  )
$$;

CREATE OR REPLACE FUNCTION app_is_teacher()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    WHERE m.org_id = app_current_org_id()
      AND m.user_id = app_current_user_id()
      AND m.status = 'active'
      AND m.role = 'teacher'
  )
$$;

-- ----------------------------------------------------------------------------
-- 4. 班级/家长关系 helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_is_guardian_of(p_student uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM guardian_links g
    WHERE g.guardian_user_id = app_current_user_id()
      AND g.student_user_id = p_student
      AND g.status = 'active'
      AND (g.org_id IS NULL OR g.org_id = app_current_org_id())
  )
$$;

CREATE OR REPLACE FUNCTION app_is_class_member(p_class uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM class_members cm
    WHERE cm.class_id = p_class
      AND cm.user_id = app_current_user_id()
  )
$$;

CREATE OR REPLACE FUNCTION app_is_class_teacher(p_class uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM class_members cm
    WHERE cm.class_id = p_class
      AND cm.user_id = app_current_user_id()
      AND cm.role IN ('teacher','assistant')
  )
$$;

CREATE OR REPLACE FUNCTION app_is_teacher_of(p_student uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM class_members t
    JOIN class_members s ON s.class_id = t.class_id
    JOIN classes c ON c.id = t.class_id
    WHERE t.user_id = app_current_user_id()
      AND t.role IN ('teacher','assistant')
      AND s.user_id = p_student
      AND c.org_id = app_current_org_id()
      AND c.status = 'active'
  )
$$;

CREATE OR REPLACE FUNCTION app_can_access_student(p_student uuid)
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT p_student = app_current_user_id()
      OR app_is_org_admin()
      OR app_is_teacher_of(p_student)
      OR app_is_guardian_of(p_student)
$$;

CREATE OR REPLACE FUNCTION app_can_access_class(p_class uuid)
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT app_is_internal()
      OR app_is_org_admin()
      OR app_is_class_teacher(p_class)
$$;

-- ----------------------------------------------------------------------------
-- 5. 题目/内容/课程/作业 helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_can_read_question(p_question uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM questions q
    WHERE q.id = p_question
      AND (
        (q.visibility = 'platform' AND q.status = 'published' AND q.verified)
        OR (
          q.owner_org_id = app_current_org_id()
          AND (
            app_is_staff()
            OR (q.status = 'published' AND q.verified)
            OR (q.visibility = 'private' AND q.creator_user_id = app_current_user_id())
          )
        )
        OR (q.visibility = 'private' AND q.creator_user_id = app_current_user_id())
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_manage_question(p_question uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM questions q
    WHERE q.id = p_question
      AND (
        app_is_internal()
        OR (q.owner_org_id = app_current_org_id() AND app_is_staff())
        OR (q.visibility = 'private' AND q.creator_user_id = app_current_user_id())
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_read_content(p_content uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM content_items ci
    WHERE ci.id = p_content
      AND (
        (ci.visibility = 'public' AND ci.status = 'published' AND ci.published_version_id IS NOT NULL)
        OR (
          ci.owner_org_id = app_current_org_id()
          AND (
            app_is_staff()
            OR (ci.status = 'published' AND ci.published_version_id IS NOT NULL)
          )
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_manage_content(p_content uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM content_items ci
    WHERE ci.id = p_content
      AND (
        app_is_internal()
        OR (ci.owner_org_id = app_current_org_id() AND app_is_staff())
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_read_lesson(p_lesson uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM lessons l
    WHERE l.id = p_lesson
      AND app_can_read_content(l.content_item_id)
  )
$$;

CREATE OR REPLACE FUNCTION app_can_manage_lesson(p_lesson uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM lessons l
    WHERE l.id = p_lesson
      AND app_can_manage_content(l.content_item_id)
  )
$$;

CREATE OR REPLACE FUNCTION app_can_access_assignment(p_assignment uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM assignments a
    WHERE a.id = p_assignment
      AND a.org_id = app_current_org_id()
      AND (
        app_is_org_admin()
        OR (app_is_teacher() AND app_is_class_teacher(a.class_id))
        OR (a.status = 'published' AND app_is_class_member(a.class_id))
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_access_submission(p_submission uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM submissions s
    WHERE s.id = p_submission
      AND s.org_id = app_current_org_id()
      AND (
        s.student_id = app_current_user_id()
        OR app_is_teacher_of(s.student_id)
        OR app_is_org_admin()
        OR app_is_guardian_of(s.student_id)
      )
  )
$$;

CREATE OR REPLACE FUNCTION app_can_read_asset(p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM lesson_blocks lb
    JOIN lessons l ON l.id = lb.lesson_id
    WHERE lb.asset_id = p_asset
      AND app_can_read_lesson(l.id)
  )
  OR EXISTS (
    SELECT 1
    FROM assets a
    WHERE a.id = p_asset
      AND a.org_id = app_current_org_id()
      AND app_is_staff()
  )
$$;

-- helper 权限：只给 app_runtime；app_internal 可绕过 RLS
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_current_org_id()','app_current_user_id()','app_current_role()',
    'app_is_internal()','app_is_org_member()','app_is_org_member_of(uuid)',
    'app_is_member_of_org(uuid)',
    'app_is_org_admin()','app_is_content_editor()','app_is_staff()','app_is_teacher()',
    'app_is_guardian_of(uuid)','app_is_class_member(uuid)','app_is_class_teacher(uuid)',
    'app_is_teacher_of(uuid)','app_can_access_student(uuid)','app_can_access_class(uuid)',
    'app_can_read_question(uuid)','app_can_manage_question(uuid)',
    'app_can_read_content(uuid)','app_can_manage_content(uuid)',
    'app_can_read_lesson(uuid)','app_can_manage_lesson(uuid)',
    'app_can_access_assignment(uuid)','app_can_access_submission(uuid)',
    'app_can_read_asset(uuid)'
  ]
  LOOP
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO app_runtime', f);
    EXCEPTION WHEN undefined_function THEN
      RAISE NOTICE 'helper 不存在，跳过: %', f;
    END;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 6. 启用 RLS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'orgs','users','student_credentials','otp_challenges','memberships','sessions',
    'invitations','guardian_links','consents','subjects','knowledge_points',
    'prerequisite_edges','misconceptions','curriculum_standards','kp_standards',
    'questions','question_knowledge_points','attempts','diagnoses','diagnosis_attempts',
    'mastery','mastery_snapshots','learning_paths','learning_path_items','assets',
    'content_items','content_versions','content_knowledge_points','lessons','lesson_blocks',
    'content_reviews','classes','class_members','assignments','assignment_questions',
    'submissions','reports','plans','orders','subscriptions','entitlements','usage_ledger',
    'ai_runs','prompt_versions','eval_datasets','eval_items','eval_runs','eval_results',
    'event_log','audit_log','jobs','lesson_progress','learning_sessions','interactive_events','external_refs',
    'openmaic_owner_bindings','payment_events','idempotency_keys','ai_feedback','feature_flags',
    'textbook_editions','textbook_sections','content_chunks','kp_textbook_mappings',
    'notifications','review_tasks','diagnostic_sessions','diagnostic_session_items','content_version_transitions'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 7. 策略：租户/身份
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_orgs_select ON orgs;
CREATE POLICY rls_orgs_select ON orgs
  FOR SELECT TO app_runtime
  USING (id = app_current_org_id() OR app_is_member_of_org(id));

DROP POLICY IF EXISTS rls_orgs_update ON orgs;
CREATE POLICY rls_orgs_update ON orgs
  FOR UPDATE TO app_runtime
  USING (id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_users_select ON users;
CREATE POLICY rls_users_select ON users
  FOR SELECT TO app_runtime
  USING (
    id = app_current_user_id()
    OR (app_is_staff() AND app_is_org_member_of(users.id))
  );

DROP POLICY IF EXISTS rls_users_update ON users;
CREATE POLICY rls_users_update ON users
  FOR UPDATE TO app_runtime
  USING (id = app_current_user_id())
  WITH CHECK (id = app_current_user_id());

DROP POLICY IF EXISTS rls_memberships_select ON memberships;
CREATE POLICY rls_memberships_select ON memberships
  FOR SELECT TO app_runtime
  USING (user_id = app_current_user_id() OR app_is_org_admin());

DROP POLICY IF EXISTS rls_memberships_write ON memberships;
CREATE POLICY rls_memberships_write ON memberships
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_sessions_all ON sessions;
CREATE POLICY rls_sessions_all ON sessions
  FOR ALL TO app_runtime
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_invitations_all ON invitations;
CREATE POLICY rls_invitations_all ON invitations
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

-- 学生本人（含个人空间 owner）可以创建并查看自己的家长邀请。
DROP POLICY IF EXISTS rls_invitations_inviter_select ON invitations;
CREATE POLICY rls_invitations_inviter_select ON invitations
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND invited_by = app_current_user_id());

DROP POLICY IF EXISTS rls_invitations_inviter_insert ON invitations;
CREATE POLICY rls_invitations_inviter_insert ON invitations
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND invited_by = app_current_user_id()
    AND role = 'parent'
  );

DROP POLICY IF EXISTS rls_guardian_links_select ON guardian_links;
CREATE POLICY rls_guardian_links_select ON guardian_links
  FOR SELECT TO app_runtime
  USING (
    guardian_user_id = app_current_user_id()
    OR student_user_id = app_current_user_id()
    OR app_is_org_admin()
  );

DROP POLICY IF EXISTS rls_guardian_links_write ON guardian_links;
CREATE POLICY rls_guardian_links_write ON guardian_links
  FOR ALL TO app_runtime
  USING (
    (guardian_user_id = app_current_user_id()
     OR student_user_id = app_current_user_id()
     OR app_is_org_admin())
    AND (org_id IS NULL OR org_id = app_current_org_id())
  )
  WITH CHECK (
    (guardian_user_id = app_current_user_id()
     OR student_user_id = app_current_user_id()
     OR app_is_org_admin())
    AND (org_id IS NULL OR org_id = app_current_org_id())
  );

DROP POLICY IF EXISTS rls_consents_select ON consents;
CREATE POLICY rls_consents_select ON consents
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR subject_user_id = app_current_user_id()
    OR app_is_org_admin()
  );

DROP POLICY IF EXISTS rls_consents_write ON consents;
CREATE POLICY rls_consents_write ON consents
  FOR ALL TO app_runtime
  USING (
    (user_id = app_current_user_id()
     OR app_is_guardian_of(subject_user_id)
     OR app_is_org_admin())
    AND (org_id IS NULL OR org_id = app_current_org_id())
  )
  WITH CHECK (
    (user_id = app_current_user_id()
     OR app_is_guardian_of(subject_user_id)
     OR app_is_org_admin())
    AND (org_id IS NULL OR org_id = app_current_org_id())
  );

DROP POLICY IF EXISTS rls_student_credentials_select ON student_credentials;
CREATE POLICY rls_student_credentials_select ON student_credentials
  FOR SELECT TO app_runtime
  USING (user_id = app_current_user_id() OR app_is_org_admin());

DROP POLICY IF EXISTS rls_student_credentials_write ON student_credentials;
CREATE POLICY rls_student_credentials_write ON student_credentials
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

-- otp_challenges 只允许认证服务（app_internal）访问，app_runtime 无策略 = 默认拒绝
-- payment_events 同理：支付回调落库只允许服务角色。

-- ----------------------------------------------------------------------------
-- 8. 策略：平台字典/配置（只读）
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'plans','subjects','curriculum_standards','knowledge_points',
    'prerequisite_edges','kp_standards','feature_flags'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_%I_select ON public.%I', t, t);
    EXECUTE format('CREATE POLICY rls_%I_select ON public.%I FOR SELECT TO app_runtime USING (true)', t, t);
  END LOOP;
END $$;

-- prompt_versions / eval_* 只允许内部角色，app_runtime 无策略 = 默认拒绝。

-- 教材目录：平台教材对所有已认证用户只读；机构私有教材仅本机构可见。
-- 写操作不向 app_runtime 开放，由内部 ETL/运营角色维护。
DROP POLICY IF EXISTS rls_textbook_editions_select ON textbook_editions;
CREATE POLICY rls_textbook_editions_select ON textbook_editions
  FOR SELECT TO app_runtime
  USING (visibility = 'platform' OR owner_org_id = app_current_org_id());

-- 教材章节结构与非人工映射只读；正文切片仅内容服务（app_content）可读。
DROP POLICY IF EXISTS rls_textbook_sections_select ON textbook_sections;
CREATE POLICY rls_textbook_sections_select ON textbook_sections
  FOR SELECT TO app_runtime
  USING (true);

DROP POLICY IF EXISTS rls_kp_textbook_mappings_select ON kp_textbook_mappings;
CREATE POLICY rls_kp_textbook_mappings_select ON kp_textbook_mappings
  FOR SELECT TO app_runtime
  USING (true);

-- ----------------------------------------------------------------------------
-- 9. 策略：题库
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_questions_select ON questions;
CREATE POLICY rls_questions_select ON questions
  FOR SELECT TO app_runtime
  USING (app_can_read_question(id));

DROP POLICY IF EXISTS rls_questions_insert ON questions;
CREATE POLICY rls_questions_insert ON questions
  FOR INSERT TO app_runtime
  WITH CHECK (
    owner_org_id = app_current_org_id()
    AND creator_user_id = app_current_user_id()
    AND (app_is_staff() OR visibility = 'private')
  );

DROP POLICY IF EXISTS rls_questions_update ON questions;
CREATE POLICY rls_questions_update ON questions
  FOR UPDATE TO app_runtime
  USING (app_can_manage_question(id))
  WITH CHECK (app_can_manage_question(id));

DROP POLICY IF EXISTS rls_questions_delete ON questions;
CREATE POLICY rls_questions_delete ON questions
  FOR DELETE TO app_runtime
  USING (app_can_manage_question(id));

DROP POLICY IF EXISTS rls_question_kp_select ON question_knowledge_points;
CREATE POLICY rls_question_kp_select ON question_knowledge_points
  FOR SELECT TO app_runtime
  USING (app_can_read_question(question_id));

DROP POLICY IF EXISTS rls_question_kp_write ON question_knowledge_points;
CREATE POLICY rls_question_kp_write ON question_knowledge_points
  FOR ALL TO app_runtime
  USING (app_can_manage_question(question_id))
  WITH CHECK (app_can_manage_question(question_id));

DROP POLICY IF EXISTS rls_misconceptions_select ON misconceptions;
CREATE POLICY rls_misconceptions_select ON misconceptions
  FOR SELECT TO app_runtime
  USING (
    (visibility = 'platform' AND verified)
    OR (org_id = app_current_org_id() AND app_is_staff())
  );

DROP POLICY IF EXISTS rls_misconceptions_write ON misconceptions;
CREATE POLICY rls_misconceptions_write ON misconceptions
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_staff())
  WITH CHECK (org_id = app_current_org_id() AND app_is_staff());

-- ----------------------------------------------------------------------------
-- 10. 策略：学习数据（self / guardian / teacher-of-class / org admin）
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_attempts_select ON attempts;
CREATE POLICY rls_attempts_select ON attempts
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_attempts_insert ON attempts;
CREATE POLICY rls_attempts_insert ON attempts
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_read_question(question_id)
  );

DROP POLICY IF EXISTS rls_diagnoses_select ON diagnoses;
CREATE POLICY rls_diagnoses_select ON diagnoses
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_diagnoses_insert ON diagnoses;
CREATE POLICY rls_diagnoses_insert ON diagnoses
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_diagnoses_update ON diagnoses;
CREATE POLICY rls_diagnoses_update ON diagnoses
  FOR UPDATE TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_diagnosis_attempts_select ON diagnosis_attempts;
CREATE POLICY rls_diagnosis_attempts_select ON diagnosis_attempts
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM diagnoses d
      WHERE d.id = diagnosis_attempts.diagnosis_id
        AND d.org_id = app_current_org_id()
        AND app_can_access_student(d.user_id)
    )
  );

DROP POLICY IF EXISTS rls_diagnosis_attempts_insert ON diagnosis_attempts;
CREATE POLICY rls_diagnosis_attempts_insert ON diagnosis_attempts
  FOR INSERT TO app_runtime
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM diagnoses d
      WHERE d.id = diagnosis_attempts.diagnosis_id
        AND d.org_id = app_current_org_id()
        AND (d.user_id = app_current_user_id() OR app_is_staff())
    )
  );

DROP POLICY IF EXISTS rls_mastery_select ON mastery;
CREATE POLICY rls_mastery_select ON mastery
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_mastery_write ON mastery;
CREATE POLICY rls_mastery_write ON mastery
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_mastery_snapshots_select ON mastery_snapshots;
CREATE POLICY rls_mastery_snapshots_select ON mastery_snapshots
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM mastery m
      WHERE m.org_id = mastery_snapshots.org_id
        AND m.user_id = mastery_snapshots.user_id
        AND m.knowledge_point_id = mastery_snapshots.knowledge_point_id
        AND app_can_access_student(m.user_id)
    )
  );

DROP POLICY IF EXISTS rls_mastery_snapshots_write ON mastery_snapshots;
CREATE POLICY rls_mastery_snapshots_write ON mastery_snapshots
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_staff())
  WITH CHECK (org_id = app_current_org_id() AND app_is_staff());

DROP POLICY IF EXISTS rls_learning_paths_select ON learning_paths;
CREATE POLICY rls_learning_paths_select ON learning_paths
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_learning_paths_write ON learning_paths;
CREATE POLICY rls_learning_paths_write ON learning_paths
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_learning_path_items_select ON learning_path_items;
CREATE POLICY rls_learning_path_items_select ON learning_path_items
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM learning_paths lp
      WHERE lp.id = learning_path_items.path_id
        AND lp.org_id = app_current_org_id()
        AND app_can_access_student(lp.user_id)
    )
  );

DROP POLICY IF EXISTS rls_learning_path_items_write ON learning_path_items;
CREATE POLICY rls_learning_path_items_write ON learning_path_items
  FOR ALL TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM learning_paths lp
      WHERE lp.id = learning_path_items.path_id
        AND lp.org_id = app_current_org_id()
        AND (lp.user_id = app_current_user_id() OR app_is_staff())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM learning_paths lp
      WHERE lp.id = learning_path_items.path_id
        AND lp.org_id = app_current_org_id()
        AND (lp.user_id = app_current_user_id() OR app_is_staff())
    )
  );

DROP POLICY IF EXISTS rls_reports_select ON reports;
CREATE POLICY rls_reports_select ON reports
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (
      user_id = app_current_user_id()
      OR app_can_access_student(user_id)
      OR (class_id IS NOT NULL AND app_can_access_class(class_id))
    )
  );

DROP POLICY IF EXISTS rls_reports_write ON reports;
CREATE POLICY rls_reports_write ON reports
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (
      app_is_staff()
      OR (user_id = app_current_user_id() AND type = 'weekly')
    )
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (
      app_is_staff()
      OR (user_id = app_current_user_id() AND type = 'weekly')
    )
  );

DROP POLICY IF EXISTS rls_lesson_progress_select ON lesson_progress;
CREATE POLICY rls_lesson_progress_select ON lesson_progress
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_can_access_student(user_id))
  );

DROP POLICY IF EXISTS rls_lesson_progress_write ON lesson_progress;
CREATE POLICY rls_lesson_progress_write ON lesson_progress
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_read_lesson(lesson_id)
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_read_lesson(lesson_id)
  );

DROP POLICY IF EXISTS rls_learning_sessions_select ON learning_sessions;
CREATE POLICY rls_learning_sessions_select ON learning_sessions
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
  );

DROP POLICY IF EXISTS rls_learning_sessions_write ON learning_sessions;
CREATE POLICY rls_learning_sessions_write ON learning_sessions
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_read_lesson(lesson_id)
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND user_id = app_current_user_id()
    AND app_can_read_lesson(lesson_id)
  );

-- ----------------------------------------------------------------------------
-- 11. 策略：内容
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_content_items_select ON content_items;
CREATE POLICY rls_content_items_select ON content_items
  FOR SELECT TO app_runtime
  USING (app_can_read_content(id));

DROP POLICY IF EXISTS rls_content_items_insert ON content_items;
CREATE POLICY rls_content_items_insert ON content_items
  FOR INSERT TO app_runtime
  WITH CHECK (
    owner_org_id = app_current_org_id()
    AND app_is_staff()
    AND (visibility <> 'public' OR app_is_internal())
  );

DROP POLICY IF EXISTS rls_content_items_update ON content_items;
CREATE POLICY rls_content_items_update ON content_items
  FOR UPDATE TO app_runtime
  USING (
    app_can_manage_content(id)
    AND (visibility <> 'public' OR app_is_internal())
  )
  WITH CHECK (
    app_can_manage_content(id)
    AND (visibility <> 'public' OR app_is_internal())
  );

DROP POLICY IF EXISTS rls_content_items_delete ON content_items;
CREATE POLICY rls_content_items_delete ON content_items
  FOR DELETE TO app_runtime
  USING (app_can_manage_content(id));

DROP POLICY IF EXISTS rls_content_versions_select ON content_versions;
CREATE POLICY rls_content_versions_select ON content_versions
  FOR SELECT TO app_runtime
  USING (app_can_read_content(content_item_id));

DROP POLICY IF EXISTS rls_content_versions_insert ON content_versions;
CREATE POLICY rls_content_versions_insert ON content_versions
  FOR INSERT TO app_runtime
  WITH CHECK (app_can_manage_content(content_item_id));

-- content_versions 不可变：不提供 UPDATE/DELETE policy

DROP POLICY IF EXISTS rls_content_kp_select ON content_knowledge_points;
CREATE POLICY rls_content_kp_select ON content_knowledge_points
  FOR SELECT TO app_runtime
  USING (app_can_read_content(content_id));

DROP POLICY IF EXISTS rls_content_kp_write ON content_knowledge_points;
CREATE POLICY rls_content_kp_write ON content_knowledge_points
  FOR ALL TO app_runtime
  USING (app_can_manage_content(content_id))
  WITH CHECK (app_can_manage_content(content_id));

DROP POLICY IF EXISTS rls_lessons_select ON lessons;
CREATE POLICY rls_lessons_select ON lessons
  FOR SELECT TO app_runtime
  USING (app_can_read_lesson(id));

DROP POLICY IF EXISTS rls_lessons_write ON lessons;
CREATE POLICY rls_lessons_write ON lessons
  FOR ALL TO app_runtime
  USING (app_can_manage_lesson(id))
  WITH CHECK (app_can_manage_lesson(id));

DROP POLICY IF EXISTS rls_lesson_blocks_select ON lesson_blocks;
CREATE POLICY rls_lesson_blocks_select ON lesson_blocks
  FOR SELECT TO app_runtime
  USING (app_can_read_lesson(lesson_id));

DROP POLICY IF EXISTS rls_lesson_blocks_write ON lesson_blocks;
CREATE POLICY rls_lesson_blocks_write ON lesson_blocks
  FOR ALL TO app_runtime
  USING (app_can_manage_lesson(lesson_id))
  WITH CHECK (app_can_manage_lesson(lesson_id));

DROP POLICY IF EXISTS rls_content_reviews_select ON content_reviews;
CREATE POLICY rls_content_reviews_select ON content_reviews
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_content_editor());

DROP POLICY IF EXISTS rls_content_reviews_write ON content_reviews;
CREATE POLICY rls_content_reviews_write ON content_reviews
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_content_editor())
  WITH CHECK (org_id = app_current_org_id() AND app_is_content_editor());

DROP POLICY IF EXISTS rls_assets_select ON assets;
CREATE POLICY rls_assets_select ON assets
  FOR SELECT TO app_runtime
  USING (app_can_read_asset(id));

DROP POLICY IF EXISTS rls_assets_write ON assets;
CREATE POLICY rls_assets_write ON assets
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_staff())
  WITH CHECK (org_id = app_current_org_id() AND app_is_staff());

DROP POLICY IF EXISTS rls_external_refs_select ON external_refs;
CREATE POLICY rls_external_refs_select ON external_refs
  FOR SELECT TO app_runtime
  USING (app_can_read_content(content_item_id));

DROP POLICY IF EXISTS rls_external_refs_write ON external_refs;
CREATE POLICY rls_external_refs_write ON external_refs
  FOR ALL TO app_runtime
  USING (app_can_manage_content(content_item_id))
  WITH CHECK (app_can_manage_content(content_item_id));

DROP POLICY IF EXISTS rls_openmaic_bindings_all ON openmaic_owner_bindings;
CREATE POLICY rls_openmaic_bindings_all ON openmaic_owner_bindings
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

-- ----------------------------------------------------------------------------
-- 12. 策略：班级/作业/提交
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_classes_select ON classes;
CREATE POLICY rls_classes_select ON classes
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (app_is_staff() OR app_is_class_member(id))
  );

DROP POLICY IF EXISTS rls_classes_write ON classes;
CREATE POLICY rls_classes_write ON classes
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_class_members_select ON class_members;
CREATE POLICY rls_class_members_select ON class_members
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM classes c
      WHERE c.id = class_members.class_id
        AND c.org_id = app_current_org_id()
        AND (app_is_staff() OR app_is_class_member(class_members.class_id))
    )
  );

DROP POLICY IF EXISTS rls_class_members_write ON class_members;
CREATE POLICY rls_class_members_write ON class_members
  FOR ALL TO app_runtime
  USING (
    (app_is_org_admin() OR app_is_class_teacher(class_members.class_id))
    AND EXISTS (
      SELECT 1 FROM classes c
      WHERE c.id = class_members.class_id
        AND c.org_id = app_current_org_id()
    )
  )
  WITH CHECK (
    (app_is_org_admin() OR app_is_class_teacher(class_members.class_id))
    AND EXISTS (
      SELECT 1 FROM classes c
      WHERE c.id = class_members.class_id
        AND c.org_id = app_current_org_id()
    )
  );

DROP POLICY IF EXISTS rls_assignments_select ON assignments;
CREATE POLICY rls_assignments_select ON assignments
  FOR SELECT TO app_runtime
  USING (app_can_access_assignment(id));

DROP POLICY IF EXISTS rls_assignments_write ON assignments;
CREATE POLICY rls_assignments_write ON assignments
  FOR ALL TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (app_is_org_admin() OR (app_is_teacher() AND app_is_class_teacher(assignments.class_id)))
    AND EXISTS (
      SELECT 1 FROM classes c
      WHERE c.id = assignments.class_id
        AND c.org_id = app_current_org_id()
    )
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (app_is_org_admin() OR (app_is_teacher() AND app_is_class_teacher(assignments.class_id)))
    AND EXISTS (
      SELECT 1 FROM classes c
      WHERE c.id = assignments.class_id
        AND c.org_id = app_current_org_id()
    )
  );

DROP POLICY IF EXISTS rls_assignment_questions_select ON assignment_questions;
CREATE POLICY rls_assignment_questions_select ON assignment_questions
  FOR SELECT TO app_runtime
  USING (app_can_access_assignment(assignment_id));

DROP POLICY IF EXISTS rls_assignment_questions_write ON assignment_questions;
CREATE POLICY rls_assignment_questions_write ON assignment_questions
  FOR ALL TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM assignments a
      WHERE a.id = assignment_questions.assignment_id
        AND a.org_id = app_current_org_id()
        AND (app_is_org_admin() OR (app_is_teacher() AND app_is_class_teacher(a.class_id)))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM assignments a
      WHERE a.id = assignment_questions.assignment_id
        AND a.org_id = app_current_org_id()
        AND (app_is_org_admin() OR (app_is_teacher() AND app_is_class_teacher(a.class_id)))
    )
  );

DROP POLICY IF EXISTS rls_submissions_select ON submissions;
CREATE POLICY rls_submissions_select ON submissions
  FOR SELECT TO app_runtime
  USING (app_can_access_submission(id));

DROP POLICY IF EXISTS rls_submissions_insert ON submissions;
CREATE POLICY rls_submissions_insert ON submissions
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND student_id = app_current_user_id()
    AND app_can_access_assignment(assignment_id)
  );

DROP POLICY IF EXISTS rls_submissions_update ON submissions;
CREATE POLICY rls_submissions_update ON submissions
  FOR UPDATE TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (
      student_id = app_current_user_id()
      OR app_is_teacher_of(student_id)
      OR app_is_org_admin()
    )
  )
  WITH CHECK (
    org_id = app_current_org_id()
    AND (
      student_id = app_current_user_id()
      OR app_is_teacher_of(student_id)
      OR app_is_org_admin()
    )
  );

-- ----------------------------------------------------------------------------
-- 13. 策略：商业/用量/AI/运营
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS rls_orders_select ON orders;
CREATE POLICY rls_orders_select ON orders
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_orders_insert ON orders;
CREATE POLICY rls_orders_insert ON orders
  FOR INSERT TO app_runtime
  WITH CHECK (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_orders_update ON orders;
CREATE POLICY rls_orders_update ON orders
  FOR UPDATE TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_subscriptions_select ON subscriptions;
CREATE POLICY rls_subscriptions_select ON subscriptions
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_subscriptions_write ON subscriptions;
CREATE POLICY rls_subscriptions_write ON subscriptions
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_entitlements_select ON entitlements;
CREATE POLICY rls_entitlements_select ON entitlements
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_entitlements_write ON entitlements;
CREATE POLICY rls_entitlements_write ON entitlements
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin())
  WITH CHECK (org_id = app_current_org_id() AND app_is_org_admin());

DROP POLICY IF EXISTS rls_usage_ledger_select ON usage_ledger;
CREATE POLICY rls_usage_ledger_select ON usage_ledger
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_usage_ledger_insert ON usage_ledger;
CREATE POLICY rls_usage_ledger_insert ON usage_ledger
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_idempotency_keys_all ON idempotency_keys;
CREATE POLICY rls_idempotency_keys_all ON idempotency_keys
  FOR ALL TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id())
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_ai_runs_select ON ai_runs;
CREATE POLICY rls_ai_runs_select ON ai_runs
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_ai_runs_insert ON ai_runs;
CREATE POLICY rls_ai_runs_insert ON ai_runs
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_ai_feedback_select ON ai_feedback;
CREATE POLICY rls_ai_feedback_select ON ai_feedback
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (EXISTS (
      SELECT 1 FROM ai_runs r
      WHERE r.id = ai_feedback.ai_run_id
        AND r.org_id = app_current_org_id()
        AND app_is_org_admin()
    ))
  );

DROP POLICY IF EXISTS rls_ai_feedback_insert ON ai_feedback;
CREATE POLICY rls_ai_feedback_insert ON ai_feedback
  FOR INSERT TO app_runtime
  WITH CHECK (
    user_id = app_current_user_id()
    AND EXISTS (
      SELECT 1 FROM ai_runs r
      WHERE r.id = ai_feedback.ai_run_id
        AND r.org_id = app_current_org_id()
    )
  );

DROP POLICY IF EXISTS rls_jobs_select ON jobs;
CREATE POLICY rls_jobs_select ON jobs
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_staff());

DROP POLICY IF EXISTS rls_jobs_insert ON jobs;
CREATE POLICY rls_jobs_insert ON jobs
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND app_is_staff());

DROP POLICY IF EXISTS rls_event_log_select ON event_log;
CREATE POLICY rls_event_log_select ON event_log
  FOR SELECT TO app_runtime
  USING (
    user_id = app_current_user_id()
    OR (org_id = app_current_org_id() AND app_is_org_admin())
  );

DROP POLICY IF EXISTS rls_event_log_insert ON event_log;
CREATE POLICY rls_event_log_insert ON event_log
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_audit_log_select ON audit_log;
CREATE POLICY rls_audit_log_select ON audit_log
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_is_org_admin());

-- audit_log / payment_events / otp_challenges：不提供 app_runtime 写策略，
-- 只允许 app_internal(BYPASSRLS) 或受审计的服务角色写入。

-- ----------------------------------------------------------------------------
-- 14. 授权
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'orgs','memberships','sessions','invitations',
    'guardian_links','consents','subjects','knowledge_points','prerequisite_edges',
    'misconceptions','curriculum_standards','kp_standards','questions',
    'question_knowledge_points','attempts','diagnoses','diagnosis_attempts','mastery',
    'mastery_snapshots','learning_paths','learning_path_items','assets','content_items',
    'content_versions','content_knowledge_points','lessons','lesson_blocks',
    'content_reviews','classes','class_members','assignments','assignment_questions',
    'submissions','reports','plans','orders','subscriptions','entitlements',
    'usage_ledger','ai_runs','event_log','audit_log','jobs','lesson_progress',
    'learning_sessions','external_refs','openmaic_owner_bindings','idempotency_keys',
    'ai_feedback','feature_flags'
  ]
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO app_runtime', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY[
    'prompt_versions','eval_datasets','eval_items','eval_runs','eval_results',
    'otp_challenges','payment_events'
  ]
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO app_internal', t);
  END LOOP;
END $$;

-- users：app_runtime 不读取 password_hash；仅安全列 + 本人可改昵称/头像/手机号/年级/通知偏好。
GRANT SELECT (
  id, phone, email, name, avatar_url, status, grade_level, notification_preferences,
  last_login_at, created_at, updated_at
) ON users TO app_runtime;
GRANT UPDATE (name, phone, avatar_url, grade_level, notification_preferences, updated_at) ON users TO app_runtime;

-- student_credentials：app_runtime 只拿安全列，password_hash/activation_token_hash
-- 只给 app_internal（认证服务）。INSERT/UPDATE/DELETE 仍保留给机构管理员。
GRANT INSERT, UPDATE, DELETE ON student_credentials TO app_runtime;
GRANT SELECT (
  id, user_id, org_id, student_code, status, activated_at, last_login_at, created_at, updated_at
) ON student_credentials TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON student_credentials TO app_internal;
GRANT SELECT ON users, orgs, memberships TO app_internal;
GRANT SELECT ON textbook_editions TO app_runtime;
GRANT SELECT ON textbook_sections, kp_textbook_mappings TO app_runtime;

-- app_internal 是内部运营/服务角色，BYPASSRLS；为便于 Gate 0 内部任务，授予全表 DML。
-- 生产环境请按任务拆分为更小的服务角色（auth/content/billing/ops）。
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_internal;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_internal;

-- app_internal 作为内部/服务角色，绕过 RLS；仍建议按最小权限单独授权。
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;

-- ----------------------------------------------------------------------------
-- 15. student_credentials 列级保护（可选，但强烈建议）
-- ----------------------------------------------------------------------------
-- RLS 只控制行，不控制列。app_runtime 已在上面只授予安全列；
-- password_hash/activation_token_hash 只给认证服务 app_internal 读取。
-- 非认证服务统一读安全视图，避免 SELECT * 带出哈希：
CREATE OR REPLACE VIEW student_credentials_safe
WITH (security_invoker = true) AS
SELECT id, user_id, org_id, student_code, status, activated_at, last_login_at, created_at, updated_at
FROM student_credentials;

GRANT SELECT ON student_credentials_safe TO app_runtime;

-- 注意：users/student_credentials 的 RETURNING * 会因缺少 password_hash 的 SELECT 权限失败；
-- 应用应 RETURNING 安全列，或由认证服务处理 credential 写入。

-- ----------------------------------------------------------------------------
-- 16. 验收/自测（手动执行，不在脚本中自动跑）
-- ----------------------------------------------------------------------------
-- 以 app_runtime 连接后，按以下方式设置上下文：
--   BEGIN;
--   SET LOCAL app.org_id = '<org-uuid>';
--   SET LOCAL app.user_id = '<student-uuid>';
--   SET LOCAL app.user_role = 'student';
--   SELECT count(*) FROM attempts;            -- 只应看到自己的
--   SELECT count(*) FROM content_items;       -- 只应看到 published
--   SELECT count(*) FROM questions;           -- 只应看到 published+verified
--   SELECT count(*) FROM content_reviews;     -- 应为 0（学生无审核权限）
--   ROLLBACK;
--
-- 教师上下文：
--   SET LOCAL app.user_role = 'teacher';
--   SELECT count(*) FROM submissions;         -- 只应看到任教班级学生
--   SELECT count(*) FROM content_items;       -- 可看到本机构 draft
--
-- 管理员上下文：
--   SET LOCAL app.user_role = 'admin';
--   SELECT count(*) FROM memberships;         -- 本机构成员
--
-- 验证策略数量：
--   SELECT schemaname, tablename, policyname, cmd, roles
--   FROM pg_policies
--   WHERE schemaname = 'public'
--   ORDER BY tablename, policyname;
-- ============================================================================
