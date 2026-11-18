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
