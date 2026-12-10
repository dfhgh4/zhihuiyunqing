-- 机构后台代学生发起家长绑定邀请：
-- invitations.student_user_id 明确记录被绑定的学生，避免把管理员误当成学生。
ALTER TABLE invitations
  ADD COLUMN IF NOT EXISTS student_user_id uuid REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS invitations_org_student_idx
  ON invitations (org_id, student_user_id);
