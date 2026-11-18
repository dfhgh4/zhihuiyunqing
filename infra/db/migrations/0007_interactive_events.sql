-- ============================================================================
-- M5：互动内容必要交互记录
--
-- 完成互动课必须满足已发布版本声明的 requiredInteractionIds；
-- 事件由服务端按会话记录，客户端不能只发一条“100%”就完成。
-- ============================================================================

CREATE TABLE interactive_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES learning_sessions(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  content_version_id uuid NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
  interaction_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, interaction_id),
  CHECK (length(interaction_id) BETWEEN 1 AND 100)
);

CREATE INDEX interactive_events_org_time_idx
  ON interactive_events (org_id, created_at DESC);
CREATE INDEX interactive_events_user_idx ON interactive_events (user_id);

-- RLS、策略与角色授权在 gate0/m5_policies.sql 中创建：
-- 迁移阶段 app_runtime 角色和 app_current_org_id() 还不存在。
