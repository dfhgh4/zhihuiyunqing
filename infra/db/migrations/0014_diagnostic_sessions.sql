-- 诊断会话化（DIA-001 ~ DIA-009）：一次会话锁定 1—2 个目标知识点，
-- 题量上限 12，回溯深度上限 2，支持中途退出后恢复。

BEGIN;

CREATE TABLE diagnostic_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id text NOT NULL REFERENCES subjects(id),
  target_kp_ids jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(target_kp_ids) = 'array'
      AND jsonb_array_length(target_kp_ids) BETWEEN 1 AND 2),
  graph_version text,
  algorithm_version text NOT NULL DEFAULT 'session-v1',
  state text NOT NULL DEFAULT 'in_progress'
    CHECK (state IN ('in_progress', 'completed', 'abandoned')),
  max_items smallint NOT NULL DEFAULT 12
    CHECK (max_items >= 1 AND max_items <= 12),
  answered_count smallint NOT NULL DEFAULT 0,
  prerequisite_items smallint NOT NULL DEFAULT 0,
  prerequisite_depth_reached smallint NOT NULL DEFAULT 0
    CHECK (prerequisite_depth_reached >= 0 AND prerequisite_depth_reached <= 2),
  termination_reason text
    CHECK (termination_reason IS NULL OR termination_reason IN (
      'max_items', 'evidence_sufficient', 'no_more_questions',
      'student_finished', 'content_unavailable'
    )),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX diagnostic_sessions_user_idx
  ON diagnostic_sessions(org_id, user_id, state, started_at DESC);

-- 同一学生同一学科只保留一个进行中的会话，重复创建时返回该会话。
CREATE UNIQUE INDEX diagnostic_sessions_open_uq
  ON diagnostic_sessions(org_id, user_id, subject_id)
  WHERE state = 'in_progress';

CREATE TABLE diagnostic_session_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES diagnostic_sessions(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  knowledge_point_id text NOT NULL REFERENCES knowledge_points(id),
  sequence smallint NOT NULL,
  prerequisite_depth smallint NOT NULL DEFAULT 0
    CHECK (prerequisite_depth >= 0 AND prerequisite_depth <= 2),
  selection_reason text NOT NULL DEFAULT 'target_evidence'
    CHECK (selection_reason IN ('target_evidence', 'hard_prerequisite', 'target_followup')),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'answered', 'skipped')),
  attempt_id uuid REFERENCES attempts(id) ON DELETE SET NULL,
  result text CHECK (result IS NULL OR result IN ('correct', 'incorrect', 'skipped')),
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT diagnostic_session_items_sequence_uq UNIQUE (session_id, sequence),
  CONSTRAINT diagnostic_session_items_question_uq UNIQUE (session_id, question_id)
);

CREATE INDEX diagnostic_session_items_session_idx
  ON diagnostic_session_items(session_id, sequence);

ALTER TABLE diagnostic_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnostic_session_items ENABLE ROW LEVEL SECURITY;

COMMIT;
