import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  auditLog,
  db,
  orgs,
  studentCredentials,
  users,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { issueSession } from "./auth";

export const ACTIVATION_TTL_DAYS = 7;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

const SCRYPT_KEYLEN = 64;

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 生成一次性激活码；只在创建响应里返回一次。 */
export function generateActivationCode(): string {
  return randomBytes(9).toString("base64url");
}

/** 激活码只落库 hash，不保存明文。 */
export function hashActivationCode(code: string): string {
  return sha256(`student-activation:${code.trim()}`);
}

/** scrypt 密码哈希，格式 scrypt$<salt>$<hash>。 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/** 恒定时间比较密码。 */
export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

type StudentOrg = { id: string; name: string; slug: string; type: string };

async function findStudentOrg(orgSlug: string): Promise<StudentOrg> {
  const [org] = await db
    .select({
      id: orgs.id,
      name: orgs.name,
      slug: orgs.slug,
      type: orgs.type,
    })
    .from(orgs)
    .where(
      and(
        eq(orgs.slug, orgSlug.trim().toLowerCase()),
        eq(orgs.status, "active"),
      ),
    )
    .limit(1);

  if (!org || !org.slug || !["school", "training"].includes(org.type)) {
    throw new AppError("NOT_FOUND", "学校编码不存在", 404);
  }
  return { id: org.id, name: org.name, slug: org.slug, type: org.type };
}

async function findCredential(orgId: string, studentCode: string) {
  const [row] = await db
    .select()
    .from(studentCredentials)
    .where(
      and(
        eq(studentCredentials.orgId, orgId),
        eq(studentCredentials.studentCode, studentCode.trim()),
      ),
    )
    .limit(1);
  return row ?? null;
}

function locked(row: { lockedUntil: string | null }): boolean {
  return Boolean(row.lockedUntil && new Date(row.lockedUntil).getTime() > Date.now());
}

async function registerFailure(
  credentialId: string,
  failedAttempts: number,
): Promise<void> {
  const next = failedAttempts + 1;
  await db
    .update(studentCredentials)
    .set({
      failedAttempts: next,
      lockedUntil:
        next >= MAX_FAILED_ATTEMPTS
          ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString()
          : null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(studentCredentials.id, credentialId));
}

export type StudentSessionView = {
  userId: string;
  name: string | null;
  orgId: string;
  orgSlug: string;
  orgName: string;
  role: "student";
};

/**
 * 原子激活：只有仍处于 invited、且激活码哈希未变化的记录才能被激活。
 * 并发请求中只有一个会更新成功，避免后者覆盖先设置的密码。
 */
export async function activateStudentCredential(input: {
  credentialId: string;
  submittedHash: string;
  password: string;
}): Promise<boolean> {
  const now = new Date().toISOString();
  const updated = await db
    .update(studentCredentials)
    .set({
      status: "active",
      passwordHash: hashPassword(input.password),
      activatedAt: now,
      activationTokenHash: null,
      activationExpiresAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(studentCredentials.id, input.credentialId),
        eq(studentCredentials.status, "invited"),
        eq(studentCredentials.activationTokenHash, input.submittedHash),
      ),
    )
    .returning({ id: studentCredentials.id });
  return updated.length > 0;
}

async function openStudentSession(input: {
  credential: typeof studentCredentials.$inferSelect;
  org: StudentOrg;
}): Promise<StudentSessionView> {
  const now = new Date().toISOString();
  await db
    .update(studentCredentials)
    .set({
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: now,
      updatedAt: now,
    })
    .where(eq(studentCredentials.id, input.credential.id));

  await db
    .update(users)
    .set({ lastLoginAt: now })
    .where(eq(users.id, input.credential.userId));

  const [user] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, input.credential.userId))
    .limit(1);

  if (!user) {
    throw new AppError("NOT_FOUND", "学生账号不存在", 404);
  }

  await issueSession(user.id, input.org.id);

  return {
    userId: user.id,
    name: user.name,
    orgId: input.org.id,
    orgSlug: input.org.slug,
    orgName: input.org.name,
    role: "student",
  };
}

/** 学号 + 一次性激活码 + 初始密码 → 激活并登录。 */
export async function activateStudent(input: {
  orgSlug: string;
  studentCode: string;
  activationCode: string;
  password: string;
}): Promise<StudentSessionView> {
  const org = await findStudentOrg(input.orgSlug);
  const credential = await findCredential(org.id, input.studentCode);

  if (!credential) {
    throw new AppError("NOT_FOUND", "学号不存在，请联系教师", 404);
  }
  if (credential.status === "active") {
    throw new AppError("CONFLICT", "该学号已激活，请直接登录", 409);
  }
  if (credential.status === "disabled") {
    throw new AppError("FORBIDDEN", "该学号已停用", 403);
  }
  if (locked(credential)) {
    throw new AppError("RATE_LIMITED", "尝试次数过多，请稍后再试", 429);
  }
  if (
    credential.activationExpiresAt &&
    new Date(credential.activationExpiresAt).getTime() <= Date.now()
  ) {
    throw new AppError("VALIDATION_ERROR", "激活码已过期，请联系教师重新生成", 400);
  }

  const submitted = hashActivationCode(input.activationCode);
  if (
    !credential.activationTokenHash ||
    !safeEqualHex(submitted, credential.activationTokenHash)
  ) {
    await registerFailure(credential.id, credential.failedAttempts);
    throw new AppError("AUTH_REQUIRED", "激活码错误", 401);
  }

  const activated = await activateStudentCredential({
    credentialId: credential.id,
    submittedHash: submitted,
    password: input.password,
  });
  if (!activated) {
    throw new AppError(
      "CONFLICT",
      "该学号已被激活或激活码已更新，请直接登录或联系教师",
      409,
    );
  }

  await db.insert(auditLog).values({
    orgId: org.id,
    actorId: credential.userId,
    action: "student.activated",
    targetType: "student_credential",
    targetId: credential.id,
    after: { studentCode: credential.studentCode },
  });

  return openStudentSession({ credential, org });
}

/** 学号 + 密码登录；失败次数超限后锁定。 */
export async function loginStudent(input: {
  orgSlug: string;
  studentCode: string;
  password: string;
}): Promise<StudentSessionView> {
  const org = await findStudentOrg(input.orgSlug);
  const credential = await findCredential(org.id, input.studentCode);

  if (!credential) {
    throw new AppError("AUTH_REQUIRED", "学号或密码错误", 401);
  }
  if (credential.status === "invited") {
    throw new AppError("FORBIDDEN", "账号尚未激活，请先使用激活码", 403);
  }
  if (credential.status === "disabled") {
    throw new AppError("FORBIDDEN", "该学号已停用", 403);
  }
  if (locked(credential)) {
    throw new AppError("RATE_LIMITED", "密码错误次数过多，请稍后再试", 429);
  }

  if (!verifyPassword(input.password, credential.passwordHash)) {
    await registerFailure(credential.id, credential.failedAttempts);
    throw new AppError("AUTH_REQUIRED", "学号或密码错误", 401);
  }

  return openStudentSession({ credential, org });
}
