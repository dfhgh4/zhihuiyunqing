-- ============================================================================
-- M2 策略补丁
-- 1. lessons INSERT：通用写策略依赖 app_can_manage_lesson(id)，该函数会回查
--    lessons，新行在 INSERT 时还不存在，导致内容服务无法创建 lesson。
-- 2. 家长授权：必须同时满足 active guardian_link 与有效 parental_consent；
--    撤回后立即失效。邀请接受/授权撤回需要跨成员关系写入，使用
--    SECURITY DEFINER 函数封闭为单一入口，避免放开整表写权限。
-- ============================================================================

DROP POLICY IF EXISTS rls_lessons_insert ON lessons;
CREATE POLICY rls_lessons_insert ON lessons
  FOR INSERT TO app_runtime
  WITH CHECK (app_can_manage_content(content_item_id));

-- ----------------------------------------------------------------------------
-- 家长可见性 helper
-- ----------------------------------------------------------------------------

-- 家长是否是 p_student 的有效监护人：关系 active 且同意未被撤回。
CREATE OR REPLACE FUNCTION app_is_guardian_of(p_student uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM guardian_links g
    JOIN consents c ON c.id = g.consent_id
    WHERE g.guardian_user_id = app_current_user_id()
      AND g.student_user_id = p_student
      AND g.status = 'active'
      AND (g.org_id IS NULL OR g.org_id = app_current_org_id())
      AND c.type = 'parental_consent'
      AND c.granted = true
      AND c.revoked_at IS NULL
  )
$$;

-- 反向：p_guardian 是否是当前学生的有效监护人（学生端展示家长信息用）。
CREATE OR REPLACE FUNCTION app_is_guardian_for(p_guardian uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM guardian_links g
    JOIN consents c ON c.id = g.consent_id
    WHERE g.student_user_id = app_current_user_id()
      AND g.guardian_user_id = p_guardian
      AND g.status = 'active'
      AND (g.org_id IS NULL OR g.org_id = app_current_org_id())
      AND c.type = 'parental_consent'
      AND c.granted = true
      AND c.revoked_at IS NULL
  )
$$;

-- 学生与家长可互看基础资料，但仅限已授权且未撤回的关系。
DROP POLICY IF EXISTS rls_users_select ON users;
CREATE POLICY rls_users_select ON users
  FOR SELECT TO app_runtime
  USING (
    id = app_current_user_id()
    OR (app_is_staff() AND app_is_org_member_of(id))
    OR app_is_guardian_of(id)
    OR app_is_guardian_for(id)
  );

-- ----------------------------------------------------------------------------
-- 接受家长邀请：校验 token、邮箱匹配、写入同意、激活关系、加入工作区。
-- 返回 NULL 表示邀请无效/过期/不属于当前账号。
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_accept_guardian_invite(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user users%ROWTYPE;
  v_inv invitations%ROWTYPE;
  v_link guardian_links%ROWTYPE;
  v_consent_id uuid;
  v_student uuid;
  v_version constant text := 'parental-consent-v1';
BEGIN
  SELECT * INTO v_user FROM users WHERE id = app_current_user_id();
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_inv
  FROM invitations
  WHERE token_hash = p_token_hash
    AND role = 'parent'
    AND accepted_at IS NULL
    AND expires_at > now()
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- 邀请必须发给当前登录账号（邮箱或手机号匹配）。
  IF NOT (
    (v_inv.email IS NOT NULL AND v_user.email IS NOT NULL
      AND lower(v_inv.email) = lower(v_user.email))
    OR (v_inv.phone IS NOT NULL AND v_user.phone IS NOT NULL
      AND v_inv.phone = v_user.phone)
  ) THEN
    RETURN NULL;
  END IF;

  -- 学生由邀请显式指定；旧的学生本人邀请回退到 invited_by。
  v_student := COALESCE(v_inv.student_user_id, v_inv.invited_by);
  IF v_student = v_user.id THEN
    RETURN NULL;
  END IF;

  -- 学生必须属于本机构：普通机构为 student，个人空间为 owner。
  IF NOT EXISTS (
    SELECT 1
    FROM memberships m
    JOIN orgs o ON o.id = m.org_id
    WHERE m.org_id = v_inv.org_id
      AND m.user_id = v_student
      AND m.status = 'active'
      AND (
        m.role = 'student'
        OR (o.type = 'personal' AND m.role = 'owner')
      )
  ) THEN
    RETURN NULL;
  END IF;

  -- 幂等：同一 (guardian, student, org) 复用 consent 行。
  SELECT c.id INTO v_consent_id
  FROM consents c
  WHERE c.user_id = v_user.id
    AND c.subject_user_id = v_student
    AND c.type = 'parental_consent'
    AND COALESCE(c.org_id, '00000000-0000-0000-0000-000000000000'::uuid)
      = COALESCE(v_inv.org_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ORDER BY c.created_at DESC
  LIMIT 1;

  IF v_consent_id IS NULL THEN
    INSERT INTO consents (user_id, subject_user_id, org_id, type, version, granted, granted_at)
    VALUES (v_user.id, v_student, v_inv.org_id, 'parental_consent', v_version, true, now())
    RETURNING id INTO v_consent_id;
  ELSE
    UPDATE consents
    SET granted = true, granted_at = now(), revoked_at = NULL, version = v_version
    WHERE id = v_consent_id;
  END IF;

  SELECT * INTO v_link
  FROM guardian_links
  WHERE guardian_user_id = v_user.id
    AND student_user_id = v_student
    AND COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)
      = COALESCE(v_inv.org_id, '00000000-0000-0000-0000-000000000000'::uuid)
  LIMIT 1;

  IF FOUND THEN
    UPDATE guardian_links
    SET status = 'active', consent_id = v_consent_id, updated_at = now()
    WHERE id = v_link.id;
    v_link.consent_id := v_consent_id;
    v_link.status := 'active';
  ELSE
    INSERT INTO guardian_links (guardian_user_id, student_user_id, org_id, relation, status, consent_id)
    VALUES (v_user.id, v_student, v_inv.org_id, 'parent', 'active', v_consent_id)
    ON CONFLICT DO NOTHING
    RETURNING * INTO v_link;

    IF v_link.id IS NULL THEN
      SELECT * INTO v_link
      FROM guardian_links
      WHERE guardian_user_id = v_user.id
        AND student_user_id = v_student
        AND COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)
          = COALESCE(v_inv.org_id, '00000000-0000-0000-0000-000000000000'::uuid)
      LIMIT 1;
      UPDATE guardian_links
      SET status = 'active', consent_id = v_consent_id, updated_at = now()
      WHERE id = v_link.id;
    END IF;
  END IF;

  INSERT INTO memberships (org_id, user_id, role, status, joined_at)
  VALUES (v_inv.org_id, v_user.id, 'parent', 'active', now())
  ON CONFLICT (org_id, user_id, role)
  DO UPDATE SET status = 'active', joined_at = COALESCE(memberships.joined_at, now()), updated_at = now();

  UPDATE invitations SET accepted_at = now() WHERE id = v_inv.id;

  INSERT INTO audit_log (org_id, actor_id, action, target_type, target_id, after)
  VALUES (
    v_inv.org_id, v_user.id, 'guardian.accept', 'guardian_link', v_link.id::text,
    jsonb_build_object(
      'student_user_id', v_student,
      'consent_id', v_consent_id,
      'invitation_id', v_inv.id
    )
  );

  RETURN jsonb_build_object(
    'orgId', v_inv.org_id,
    'studentUserId', v_student,
    'guardianUserId', v_user.id,
    'linkId', v_link.id,
    'consentId', v_consent_id,
    'relation', 'parent'
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 撤回家长授权：学生或家长本人都可撤回；撤回后立即写 audit，并停用无剩余
-- 有效授权的 parent 成员关系。
-- 返回 NULL 表示链接不存在或调用者无权撤回。
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_revoke_guardian_link(p_link_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_link guardian_links%ROWTYPE;
  v_remaining int;
BEGIN
  SELECT * INTO v_link FROM guardian_links WHERE id = p_link_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF NOT (
    v_link.student_user_id = app_current_user_id()
    OR v_link.guardian_user_id = app_current_user_id()
  ) THEN
    RETURN NULL;
  END IF;

  UPDATE guardian_links SET status = 'revoked', updated_at = now() WHERE id = v_link.id;

  IF v_link.consent_id IS NOT NULL THEN
    UPDATE consents SET revoked_at = now()
    WHERE id = v_link.consent_id AND revoked_at IS NULL;
  END IF;

  IF v_link.org_id IS NOT NULL THEN
    SELECT count(*) INTO v_remaining
    FROM guardian_links g
    JOIN consents c ON c.id = g.consent_id
    WHERE g.guardian_user_id = v_link.guardian_user_id
      AND g.org_id = v_link.org_id
      AND g.status = 'active'
      AND c.type = 'parental_consent'
      AND c.granted = true
      AND c.revoked_at IS NULL;

    IF v_remaining = 0 THEN
      UPDATE memberships SET status = 'disabled', updated_at = now()
      WHERE org_id = v_link.org_id
        AND user_id = v_link.guardian_user_id
        AND role = 'parent';
    END IF;
  END IF;

  INSERT INTO audit_log (org_id, actor_id, action, target_type, target_id, before)
  VALUES (
    v_link.org_id, app_current_user_id(), 'guardian.revoke', 'guardian_link', v_link.id::text,
    jsonb_build_object(
      'guardian_user_id', v_link.guardian_user_id,
      'student_user_id', v_link.student_user_id,
      'consent_id', v_link.consent_id
    )
  );

  RETURN jsonb_build_object(
    'linkId', v_link.id,
    'orgId', v_link.org_id,
    'studentUserId', v_link.student_user_id,
    'guardianUserId', v_link.guardian_user_id
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 家长授权的学生列表（跨工作区只读摘要，避免家长必须先切工作区才能选学生）。
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_guardian_students()
RETURNS TABLE (
  link_id uuid,
  student_user_id uuid,
  org_id uuid,
  student_name text,
  relation text,
  consent_version text,
  granted_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.student_user_id, g.org_id, u.name, g.relation, c.version, c.granted_at
  FROM guardian_links g
  JOIN consents c ON c.id = g.consent_id
  JOIN users u ON u.id = g.student_user_id
  WHERE g.guardian_user_id = app_current_user_id()
    AND g.status = 'active'
    AND c.type = 'parental_consent'
    AND c.granted = true
    AND c.revoked_at IS NULL
  ORDER BY g.created_at
$$;
