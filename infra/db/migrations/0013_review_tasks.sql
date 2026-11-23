-- 复习闭环（REV-001 ~ REV-005）：每个知识点保留一条待复习任务。
-- 完成复习后写入下一条任务；历史任务保留，用于复习时间线与证据追溯。

BEGIN;

CREATE TABLE review_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
  subject_id text NOT NULL REFERENCES subjects(id),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'completed', 'skipped')),
  due_at timestamptz NOT NULL,
  interval_days smallint NOT NULL DEFAULT 1
    CHECK (interval_days >= 1 AND interval_days <= 60),
  independent_correct_streak smallint NOT NULL DEFAULT 0,
  consecutive_failures smallint NOT NULL DEFAULT 0,
  schedule_version text NOT NULL DEFAULT 'review-v1',
  reason text,
  source_attempt_id uuid REFERENCES attempts(id) ON DELETE SET NULL,
  completed_attempt_id uuid REFERENCES attempts(id) ON DELETE SET NULL,
  result text
    CHECK (result IS NULL OR result IN ('independent_correct', 'hinted_correct', 'incorrect', 'still_unclear')),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX review_tasks_due_idx
  ON review_tasks(org_id, user_id, state, due_at);

-- 同一学生同一知识点只允许一条待复习任务，避免重复入队。
CREATE UNIQUE INDEX review_tasks_open_uq
  ON review_tasks(org_id, user_id, knowledge_point_id)
  WHERE state = 'pending';

ALTER TABLE review_tasks ENABLE ROW LEVEL SECURITY;

COMMIT;
