import { createHmac, randomUUID } from "node:crypto";

export type DeeptutorTicketInput = {
  userId: string;
  orgId: string;
  email: string | null;
  name: string | null;
  orgType?: string | null;
};

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function ttlSeconds(): number {
  const value = Number(process.env.DEEPTUTOR_SSO_TTL_SECONDS);
  if (!Number.isFinite(value)) return 60;
  return Math.min(300, Math.max(30, Math.floor(value)));
}

/** DeepTutor 是否已配置 SSO 与地址；未配置时入口应显示为未启用。 */
export function deeptutorConfigured(): boolean {
  return Boolean(
    process.env.DEEPTUTOR_SSO_SECRET?.trim() &&
      process.env.DEEPTUTOR_API_URL?.trim() &&
      process.env.DEEPTUTOR_WEB_URL?.trim(),
  );
}

/**
 * 签发一次性 SSO 票据（HS256 JWT）。
 * DeepTutor 校验签名、iss/aud/exp 后创建会话 Cookie。
 */
export function createDeeptutorTicket(
  input: DeeptutorTicketInput,
): { ticket: string; expiresAt: number } | null {
  const secret = process.env.DEEPTUTOR_SSO_SECRET?.trim();
  if (!secret) return null;

  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds();
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: "k12",
    aud: "deeptutor",
    sub: input.userId,
    uid: input.userId,
    orgId: input.orgId,
    orgType: input.orgType ?? null,
    email: input.email,
    name: input.name,
    iat: now,
    exp,
    jti: randomUUID(),
  };

  const data = `${base64Url(JSON.stringify(header))}.${base64Url(
    JSON.stringify(payload),
  )}`;
  const signature = createHmac("sha256", secret).update(data).digest("base64url");
  return { ticket: `${data}.${signature}`, expiresAt: exp * 1000 };
}

/** DeepTutor SSO 入口；登录成功后回跳其 Web 首页。 */
export function deeptutorSsoUrl(ticket: string): string | null {
  const api = process.env.DEEPTUTOR_API_URL?.trim();
  const web = process.env.DEEPTUTOR_WEB_URL?.trim();
  if (!api || !web) return null;
  const url = new URL("/api/auth/sso", api);
  url.searchParams.set("ticket", ticket);
  url.searchParams.set("redirect", web);
  return url.toString();
}
