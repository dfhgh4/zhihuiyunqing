-- 自助邮箱修改与注销账号：扩展 OTP purpose 枚举（幂等）。
ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (purpose = ANY (ARRAY['login'::text, 'reset'::text, 'guardian_verify'::text, 'email_change'::text, 'account_delete'::text]));
