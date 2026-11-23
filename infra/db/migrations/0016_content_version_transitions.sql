-- 内容版本切换（PATH-005 / TEACH-006）：
-- 学生已开始的版本继续学完并标记 version_pinned；
-- 未开始的任务在发布新版本时自动指向新版本；教师可强制切换并留痕。

BEGIN;

ALTER TABLE learning_path_items
  ADD COLUMN IF NOT EXISTS version_pinned boolean NOT NULL DEFAULT false;

CREATE TABLE content_version_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  content_item_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  from_version_id uuid REFERENCES content_versions(id) ON DELETE SET NULL,
  to_version_id uuid NOT NULL REFERENCES content_versions(id),
  task_id uuid REFERENCES learning_path_items(id) ON DELETE SET NULL,
  student_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  mode text NOT NULL CHECK (mode IN ('publish', 'continue', 'force')),
  reason text,
  actor_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX content_version_transitions_item_idx
  ON content_version_transitions(org_id, content_item_id, created_at DESC);

ALTER TABLE content_version_transitions ENABLE ROW LEVEL SECURITY;

COMMIT;
