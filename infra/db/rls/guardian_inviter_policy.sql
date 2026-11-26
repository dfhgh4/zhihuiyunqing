-- 学校学生自建家长邀请所需的 RLS 策略（幂等，可重复执行）。
-- invitations 原有的 rls_invitations_all 只允许机构管理员；
-- 学生本人创建/查看自己的家长邀请需要额外的 inviter 策略。

DROP POLICY IF EXISTS rls_invitations_inviter_select ON invitations;
CREATE POLICY rls_invitations_inviter_select ON invitations
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND invited_by = app_current_user_id()
  );

DROP POLICY IF EXISTS rls_invitations_inviter_insert ON invitations;
CREATE POLICY rls_invitations_inviter_insert ON invitations
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND invited_by = app_current_user_id()
    AND role = 'parent'
  );
