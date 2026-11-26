import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { memberships, type RuntimeTransaction } from "@k12/db";
import { AppError } from "@k12/domain";

/**
 * 服务间同步签名。
 *
 * 请求头：`x-deeptutor-sync-key: t=<unix 秒>,v1=<hex>`
 * 签名内容：`METHOD\n<path?query>\n<timestamp>\n<sha256(body)>`
 * 5 分钟有效期，避免请求被长期重放。
 */
export const SYNC_HEADER = "x-deeptutor-sync-key";
export const SYNC_MAX_SKEW_SECONDS = 300;

export function deeptutorSyncConfigured(): boolean {
  return Boolean(process.env.DEEPTUTOR_SYNC_SECRET?.trim());
}

function secret(): string {
  const value = process.env.DEEPTUTOR_SYNC_SECRET?.trim();
  if (!value) {
    throw new AppError("FEATURE_DISABLED", "DeepTutor 同步未配置", 503);
  }
  return value;
}

function bodyDigest(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

export function signDeeptutorSyncRequest(
  method: string,
  pathWithQuery: string,
  timestampSeconds: number,
  body = "",
): string {
  const payload = `${method.toUpperCase()}\n${pathWithQuery}\n${timestampSeconds}\n${bodyDigest(body)}`;
  const signature = createHmac("sha256", secret()).update(payload).digest("hex");
  return `t=${timestampSeconds},v1=${signature}`;
}

function parseHeader(value: string): { timestamp: number; signature: string } | null {
  const parts = new Map(
    value
      .split(",")
      .map((item) => item.trim().split("=", 2) as [string, string])
      .filter(([key, val]) => Boolean(key) && Boolean(val)),
  );
  const timestamp = Number(parts.get("t"));
  const signature = parts.get("v1");
  if (!Number.isFinite(timestamp) || !signature) return null;
  return { timestamp, signature };
}

/** 校验同步请求；失败抛出 AppError（401/503），路由交给 apiHandler 统一返回。 */
export function verifyDeeptutorSyncRequest(
  request: Request,
  rawBody = "",
  now: number = Date.now(),
): void {
  if (!deeptutorSyncConfigured()) {
    throw new AppError("FEATURE_DISABLED", "DeepTutor 同步未配置", 503);
  }

  const header = request.headers.get(SYNC_HEADER);
  if (!header) {
    throw new AppError("AUTH_REQUIRED", "缺少同步签名", 401);
  }
  const parsed = parseHeader(header);
  if (!parsed) {
    throw new AppError("AUTH_REQUIRED", "同步签名格式不正确", 401);
  }

  const nowSeconds = Math.floor(now / 1000);
  if (Math.abs(nowSeconds - parsed.timestamp) > SYNC_MAX_SKEW_SECONDS) {
    throw new AppError("AUTH_REQUIRED", "同步签名已过期", 401);
  }

  const url = new URL(request.url);
  const payload = `${request.method.toUpperCase()}\n${url.pathname}${url.search}\n${parsed.timestamp}\n${bodyDigest(rawBody)}`;
  const expected = createHmac("sha256", secret()).update(payload).digest("hex");

  const left = Buffer.from(expected);
  const right = Buffer.from(parsed.signature.toLowerCase());
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new AppError("AUTH_REQUIRED", "同步签名校验失败", 401);
  }
}

/**
 * 校验同步请求中的 userId 确实是 orgId 的有效成员。
 * HMAC 只证明调用方是 DeepTutor 服务，不能证明它代言的用户属于该机构；
 * 所有带 userId/orgId 的同步读写都必须再过这一层对象授权。
 */
export async function requireDeeptutorMembership(
  tx: RuntimeTransaction,
  orgId: string,
  userId: string,
  allowedRoles?: readonly string[],
): Promise<string> {
  const [row] = await tx
    .select({ role: memberships.role, status: memberships.status })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
    .limit(1);

  if (!row || row.status !== "active") {
    throw new AppError("FORBIDDEN", "该用户不属于目标机构", 403);
  }
  if (allowedRoles && !allowedRoles.includes(row.role)) {
    throw new AppError("FORBIDDEN", "当前角色无权执行该同步操作", 403);
  }
  return row.role;
}
