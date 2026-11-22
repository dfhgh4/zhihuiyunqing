-- 站内通知（R4-4）：作业发布、周报就绪、内容审核结果等。
-- 通知只对本人可见；跨租户查询必须返回 0 行。

BEGIN;

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_dedupe_uq UNIQUE (org_id, user_id, dedupe_key)
);

CREATE INDEX notifications_user_idx
  ON notifications(org_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx
  ON notifications(org_id, user_id)
  WHERE read_at IS NULL;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY rls_notifications_select ON notifications
  FOR SELECT TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id());

CREATE POLICY rls_notifications_insert ON notifications
  FOR INSERT TO app_runtime
  WITH CHECK (
    org_id = app_current_org_id()
    AND (user_id = app_current_user_id() OR app_is_staff())
  );

CREATE POLICY rls_notifications_update ON notifications
  FOR UPDATE TO app_runtime
  USING (org_id = app_current_org_id() AND user_id = app_current_user_id())
  WITH CHECK (org_id = app_current_org_id() AND user_id = app_current_user_id());

GRANT SELECT, INSERT, UPDATE ON notifications TO app_runtime;

COMMIT;
