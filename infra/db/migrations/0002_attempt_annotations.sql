BEGIN;

CREATE TABLE attempt_annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  client_annotation_id text,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'guardian', 'teacher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX attempt_annotations_attempt_idx
  ON attempt_annotations(attempt_id, created_at);
CREATE INDEX attempt_annotations_user_time_idx
  ON attempt_annotations(user_id, created_at DESC);
CREATE UNIQUE INDEX attempt_annotations_client_idem_uq
  ON attempt_annotations(org_id, user_id, client_annotation_id)
  WHERE client_annotation_id IS NOT NULL;

CREATE TRIGGER attempt_annotations_updated_at
  BEFORE UPDATE ON attempt_annotations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
