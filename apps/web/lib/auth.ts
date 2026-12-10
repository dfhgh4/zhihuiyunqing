import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { cookies } from "next/headers";

import {
  db,
  memberships,
  orgs,
  otpChallenges,
  sessions,
  users,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { sendOtpMail } from "./mailer";
import { ensurePersonalOrg } from "./personal-org";
import { consumeFixedWindow } from "./rate-limit";
import { otpDevCodeEnabled, resolveSessionSecret } from "./runtime-config";
import { SESSION_COOKIE } from "./session-cookie";
import { sendOtpSms } from "./sms";

export type OtpChannel = "email" | "phone";

export type SessionUser = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  avatarUrl: string | null;
  status: string;
  gradeLevel: number | null;
};

export type AuthSession = {
  sessionId: string;
  userId: string;
  orgId: string;
  role: string;
  user: SessionUser;
};

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const OTP_TTL_MINUTES = 5;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_WINDOW_MINUTES = 10;
const OTP_RATE_LIMIT = 5;
const OTP_IP_RATE_LIMIT = 60;

function secret(): string {
  return resolveSessionSecret();
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function codeHash(channel: OtpChannel, subject: string, code: string): string {
  return createHmac("sha256", secret())
    .update(`${channel}:${subject}:${code}`)
    .digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function normalizeSubject(
  channel: OtpChannel,
  raw: string,
  salt = "",
): { channel: OtpChannel; subject: string; subjectHash: string } {
  const trimmed = raw.trim();
  if (channel === "email") {
    const email = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new AppError("VALIDATION_ERROR", "邮箱格式不正确", 400);
    }
    return {
      channel,
      subject: email,
      subjectHash: sha256(salt ? `email:${email}:${salt}` : `email:${email}`),
    };
  }

  const phone = trimmed.replace(/[\s-]/g, "");
  if (!/^\+?\d{6,20}$/.test(phone)) {
    throw new AppError("VALIDATION_ERROR", "手机号格式不正确", 400);
  }
  return {
    channel,
    subject: phone,
    subjectHash: sha256(salt ? `phone:${phone}:${salt}` : `phone:${phone}`),
  };
}

export type OtpPurpose = "login" | "email_change" | "account_delete";

export async function sendOtp(input: {
  channel: OtpChannel;
  subject: string;
  clientIp?: string | null;
  purpose?: OtpPurpose;
  /** 绑定到当前用户，避免同一验证码被其他账号复用。 */
  subjectSalt?: string;
}): Promise<{ expiresIn: number; devCode?: string }> {
  const purpose = input.purpose ?? "login";
  const normalized = normalizeSubject(input.channel, input.subject, input.subjectSalt);

  if (
    input.clientIp &&
    !consumeFixedWindow(
      `otp:ip:${sha256(input.clientIp)}`,
      OTP_IP_RATE_LIMIT,
      OTP_RATE_WINDOW_MINUTES * 60 * 1000,
    )
  ) {
    throw new AppError("RATE_LIMITED", "验证码发送过于频繁，请稍后再试", 429);
  }

  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(otpChallenges)
    .where(
      and(
        eq(otpChallenges.subjectHash, normalized.subjectHash),
        eq(otpChallenges.purpose, purpose),
        sql`${otpChallenges.createdAt} > now() - (${OTP_RATE_WINDOW_MINUTES} || ' minutes')::interval`,
      ),
    );
  if ((recent?.count ?? 0) >= OTP_RATE_LIMIT) {
    throw new AppError("RATE_LIMITED", "验证码发送过于频繁，请稍后再试", 429);
  }

  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await db.insert(otpChallenges).values({
    subjectType: normalized.channel,
    subjectHash: normalized.subjectHash,
    purpose,
    codeHash: codeHash(normalized.channel, normalized.subject, code),
    expiresAt: expiresAt.toISOString(),
    maxAttempts: OTP_MAX_ATTEMPTS,
  });

  const dev = otpDevCodeEnabled();
  if (dev) {
    console.info(`[otp] ${normalized.channel}:${normalized.subject} code=${code}`);
  }

  const shouldSendMail =
    process.env.NODE_ENV === "production" ||
    process.env.AUTH_OTP_SEND_MAIL === "true";
  if (normalized.channel === "email" && shouldSendMail) {
    const mail = await sendOtpMail({
      to: normalized.subject,
      code,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
    });
    if (!mail.delivered) {
      if (dev) {
        console.warn(`[otp] 邮件未投递（${mail.reason ?? "unknown"}），继续使用开发验证码`);
      } else {
        throw new AppError("INTERNAL_ERROR", "验证码发送失败，请稍后重试", 502);
      }
    }
  }

  const shouldSendSms =
    process.env.NODE_ENV === "production" ||
    process.env.AUTH_OTP_SEND_SMS === "true";
  if (normalized.channel === "phone" && shouldSendSms) {
    const sms = await sendOtpSms({
      to: normalized.subject,
      code,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
    });
    if (!sms.delivered) {
      if (dev) {
        console.warn(`[otp] 短信未投递（${sms.reason ?? "unknown"}），继续使用开发验证码`);
      } else {
        throw new AppError("INTERNAL_ERROR", "验证码发送失败，请稍后重试", 502);
      }
    }
  }

  return {
    expiresIn: OTP_TTL_MINUTES * 60,
    ...(dev ? { devCode: code } : {}),
  };
}

async function findOrCreateUser(input: {
  channel: OtpChannel;
  subject: string;
}): Promise<SessionUser> {
  const where =
    input.channel === "email"
      ? sql`lower(${users.email}) = ${input.subject}`
      : eq(users.phone, input.subject);

  const [existing] = await db
    .select({
      id: users.id,
      email: users.email,
      phone: users.phone,
      name: users.name,
      avatarUrl: users.avatarUrl,
      status: users.status,
      gradeLevel: users.gradeLevel,
    })
    .from(users)
    .where(where)
    .limit(1);

  if (existing) {
    if (existing.status !== "active") {
      throw new AppError("FORBIDDEN", "账号已停用", 403);
    }
    return existing;
  }

  const [created] = await db
    .insert(users)
    .values({
      email: input.channel === "email" ? input.subject : null,
      phone: input.channel === "phone" ? input.subject : null,
      name: input.channel === "email" ? input.subject.split("@")[0] : input.subject.slice(-4),
    })
    .returning({
      id: users.id,
      email: users.email,
      phone: users.phone,
      name: users.name,
      avatarUrl: users.avatarUrl,
      status: users.status,
      gradeLevel: users.gradeLevel,
    });

  if (!created) {
    throw new AppError("INTERNAL_ERROR", "创建用户失败", 500);
  }
  return created;
}

async function createSession(userId: string, orgId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await db.insert(sessions).values({
    userId,
    activeOrgId: orgId,
    tokenHash: sha256(token),
    expiresAt: expiresAt.toISOString(),
  });
  return token;
}

async function persistSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/** 为已校验身份的账号签发会话并写入 Cookie；供学号登录复用。 */
export async function issueSession(
  userId: string,
  orgId: string,
): Promise<{ token: string }> {
  const token = await createSession(userId, orgId);
  await persistSessionCookie(token);
  return { token };
}

/** 校验一次性验证码并标记已消费；供登录、改邮箱与注销复用。 */
export async function verifyOtpChallenge(input: {
  channel: OtpChannel;
  subject: string;
  code: string;
  purpose: OtpPurpose;
  subjectSalt?: string;
}): Promise<void> {
  const normalized = normalizeSubject(input.channel, input.subject, input.subjectSalt);
  const now = new Date();

  const [challenge] = await db
    .select()
    .from(otpChallenges)
    .where(
      and(
        eq(otpChallenges.subjectHash, normalized.subjectHash),
        eq(otpChallenges.purpose, input.purpose),
        isNull(otpChallenges.consumedAt),
        gt(otpChallenges.expiresAt, now.toISOString()),
      ),
    )
    .orderBy(desc(otpChallenges.createdAt))
    .limit(1);

  if (!challenge) {
    throw new AppError("VALIDATION_ERROR", "验证码已过期，请重新获取", 400);
  }
  if (challenge.attempts >= challenge.maxAttempts) {
    throw new AppError("RATE_LIMITED", "验证码尝试次数过多，请重新获取", 429);
  }

  await db
    .update(otpChallenges)
    .set({ attempts: sql`${otpChallenges.attempts} + 1` })
    .where(eq(otpChallenges.id, challenge.id));

  const submittedHash = codeHash(normalized.channel, normalized.subject, input.code.trim());
  if (!safeEqualHex(submittedHash, challenge.codeHash)) {
    throw new AppError("VALIDATION_ERROR", "验证码错误", 400);
  }

  await db
    .update(otpChallenges)
    .set({ consumedAt: now.toISOString() })
    .where(eq(otpChallenges.id, challenge.id));
}

export async function verifyOtpAndLogin(input: {
  channel: OtpChannel;
  subject: string;
  code: string;
}): Promise<{ token: string; user: SessionUser; orgId: string; role: string }> {
  await verifyOtpChallenge({ ...input, purpose: "login" });
  const normalized = normalizeSubject(input.channel, input.subject);
  const user = await findOrCreateUser(normalized);
  const { orgId, role } = await ensurePersonalOrg(user);
  const { token } = await issueSession(user.id, orgId);

  return { token, user, orgId, role };
}

export async function getSession(): Promise<AuthSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const [row] = await db
    .select({
      sessionId: sessions.id,
      userId: sessions.userId,
      activeOrgId: sessions.activeOrgId,
      expiresAt: sessions.expiresAt,
      email: users.email,
      phone: users.phone,
      name: users.name,
      avatarUrl: users.avatarUrl,
      status: users.status,
      gradeLevel: users.gradeLevel,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, sha256(token)))
    .limit(1);

  if (!row) return null;
  if (new Date(row.expiresAt).getTime() <= Date.now()) return null;
  if (row.status !== "active") return null;

  let orgId = row.activeOrgId;
  let [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, orgId),
        eq(memberships.userId, row.userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    const [fallback] = await db
      .select({ orgId: memberships.orgId, role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.userId, row.userId), eq(memberships.status, "active")))
      .limit(1);
    if (!fallback) return null;
    orgId = fallback.orgId;
    membership = { role: fallback.role };
    await db
      .update(sessions)
      .set({ activeOrgId: orgId, lastSeenAt: new Date().toISOString() })
      .where(eq(sessions.id, row.sessionId));
  }

  return {
    sessionId: row.sessionId,
    userId: row.userId,
    orgId,
    role: membership.role,
    user: {
      id: row.userId,
      email: row.email,
      phone: row.phone,
      name: row.name,
      avatarUrl: row.avatarUrl,
      status: row.status,
      gradeLevel: row.gradeLevel,
    },
  };
}

export async function requireSession(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) throw new AppError("AUTH_REQUIRED", "请先登录", 401);
  return session;
}

export async function switchWorkspace(sessionId: string, userId: string, orgId: string): Promise<string> {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, orgId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new AppError("FORBIDDEN", "不是该工作区成员", 403);
  }

  await db
    .update(sessions)
    .set({ activeOrgId: orgId, lastSeenAt: new Date().toISOString() })
    .where(eq(sessions.id, sessionId));

  return membership.role;
}

export async function listWorkspaces(userId: string): Promise<
  Array<{ id: string; name: string; type: string; role: string; slug: string | null }>
> {
  return db
    .select({
      id: orgs.id,
      name: orgs.name,
      type: orgs.type,
      role: memberships.role,
      slug: orgs.slug,
    })
    .from(memberships)
    .innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
    .orderBy(orgs.createdAt);
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  }
  store.delete(SESSION_COOKIE);
}
