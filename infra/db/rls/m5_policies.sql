-- ============================================================================
-- M5 互动内容 RLS
--
-- interactive_events 只允许本人按学习会话写入与读取；
-- 跨用户、跨机构默认拒绝。
-- ============================================================================

DROP POLICY IF EXISTS rls_interactive_events_select ON interactive_events;
CREATE POLICY rls_interactive_events_select ON interactive_events
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_interactive_events_insert ON interactive_events;
CREATE POLICY rls_interactive_events_insert ON interactive_events
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

GRANT SELECT, INSERT ON interactive_events TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON interactive_events TO app_internal;

-- 站内通知：只对本人可见；教职工可代为写入。
DROP POLICY IF EXISTS rls_notifications_select ON notifications;
CREATE POLICY rls_notifications_select ON notifications
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_notifications_insert ON notifications;
CREATE POLICY rls_notifications_insert ON notifications
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

DROP POLICY IF EXISTS rls_notifications_update ON notifications;
CREATE POLICY rls_notifications_update ON notifications
  FOR UPDATE TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id())
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

GRANT SELECT, INSERT, UPDATE ON notifications TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO app_internal;

-- 复习任务：本人可读写；教师/家长按学生访问关系只读。
DROP POLICY IF EXISTS rls_review_tasks_select ON review_tasks;
CREATE POLICY rls_review_tasks_select ON review_tasks
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_review_tasks_insert ON review_tasks;
CREATE POLICY rls_review_tasks_insert ON review_tasks
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_review_tasks_update ON review_tasks;
CREATE POLICY rls_review_tasks_update ON review_tasks
  FOR UPDATE TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id())
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

GRANT SELECT, INSERT, UPDATE ON review_tasks TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON review_tasks TO app_internal;

-- 诊断会话：本人可读写；教师/家长按学生访问关系只读。
DROP POLICY IF EXISTS rls_diagnostic_sessions_select ON diagnostic_sessions;
CREATE POLICY rls_diagnostic_sessions_select ON diagnostic_sessions
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND app_can_access_student(user_id));

DROP POLICY IF EXISTS rls_diagnostic_sessions_insert ON diagnostic_sessions;
CREATE POLICY rls_diagnostic_sessions_insert ON diagnostic_sessions
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_diagnostic_sessions_update ON diagnostic_sessions;
CREATE POLICY rls_diagnostic_sessions_update ON diagnostic_sessions
  FOR UPDATE TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id())
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

DROP POLICY IF EXISTS rls_diagnostic_session_items_select ON diagnostic_session_items;
CREATE POLICY rls_diagnostic_session_items_select ON diagnostic_session_items
  FOR SELECT TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM diagnostic_sessions ds
      WHERE ds.id = diagnostic_session_items.session_id
        AND ds.org_id = app_current_org_id()
        AND app_can_access_student(ds.user_id)
    )
  );

DROP POLICY IF EXISTS rls_diagnostic_session_items_write ON diagnostic_session_items;
CREATE POLICY rls_diagnostic_session_items_write ON diagnostic_session_items
  FOR ALL TO app_runtime
  USING (
    EXISTS (
      SELECT 1 FROM diagnostic_sessions ds
      WHERE ds.id = diagnostic_session_items.session_id
        AND ds.org_id = app_current_org_id()
        AND ds.user_id = app_current_user_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM diagnostic_sessions ds
      WHERE ds.id = diagnostic_session_items.session_id
        AND ds.org_id = app_current_org_id()
        AND ds.user_id = app_current_user_id()
    )
  );

GRANT SELECT, INSERT, UPDATE ON diagnostic_sessions TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON diagnostic_session_items TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON diagnostic_sessions TO app_internal;
GRANT SELECT, INSERT, UPDATE, DELETE ON diagnostic_session_items TO app_internal;

-- 内容版本切换审计：教职工可写，学生/家长按访问关系只读。
DROP POLICY IF EXISTS rls_content_version_transitions_select ON content_version_transitions;
CREATE POLICY rls_content_version_transitions_select ON content_version_transitions
  FOR SELECT TO app_runtime
  USING (
    org_id = app_current_org_id()
    AND (
      app_is_staff()
      OR student_user_id = app_current_user_id()
      OR app_can_access_student(student_user_id)
    )
  );

DROP POLICY IF EXISTS rls_content_version_transitions_insert ON content_version_transitions;
CREATE POLICY rls_content_version_transitions_insert ON content_version_transitions
  FOR INSERT TO app_runtime
  WITH CHECK (org_id = app_current_org_id() AND app_is_staff());

GRANT SELECT, INSERT ON content_version_transitions TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON content_version_transitions TO app_internal;
