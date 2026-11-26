/**
 * Cookie 会话写请求的 CSRF/同源校验（A-01）。
 *
 * SameSite=Lax 只作为纵深防御：这里对带会话 Cookie 的非安全方法再做
 * Origin / Fetch Metadata 校验。没有 Cookie 的服务间调用（HMAC、内部令牌）
 * 不经过本判断。纯函数便于单测。
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type CsrfCheckInput = {
  method: string;
  hasSessionCookie: boolean;
  origin: string | null;
  secFetchSite: string | null;
  host: string | null;
  forwardedHost: string | null;
  /** 额外允许的完整 Origin（如 APP_URL），未配置时只比对请求 Host。 */
  allowedOrigins?: string[];
  /** 严格模式：缺少 Origin/Fetch Metadata 的写请求也拒绝（默认关闭以兼容 API 客户端）。 */
  strict?: boolean;
};

export type CsrfDecision = {
  allowed: boolean;
  reason: string;
};

function normalizeHost(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim().toLowerCase();
  return first && first.length > 0 ? first : null;
}

function parseOrigin(value: string | null): URL | null {
  if (!value || value === "null") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function evaluateCsrf(input: CsrfCheckInput): CsrfDecision {
  if (!input.hasSessionCookie || SAFE_METHODS.has(input.method.toUpperCase())) {
    return { allowed: true, reason: "not_applicable" };
  }

  const site = input.secFetchSite?.trim().toLowerCase() ?? null;
  if (site === "cross-site") {
    return { allowed: false, reason: "sec_fetch_cross_site" };
  }

  const origin = parseOrigin(input.origin);
  if (origin) {
    const allowedOrigins = new Set(
      (input.allowedOrigins ?? [])
        .map((value) => parseOrigin(value))
        .filter((value): value is URL => value !== null)
        .map((value) => value.origin.toLowerCase()),
    );
    if (allowedOrigins.has(origin.origin.toLowerCase())) {
      return { allowed: true, reason: "allowed_origin" };
    }
    const host = normalizeHost(input.forwardedHost) ?? normalizeHost(input.host);
    if (host && origin.host.toLowerCase() === host) {
      return { allowed: true, reason: "same_host" };
    }
    return { allowed: false, reason: "origin_mismatch" };
  }

  if (input.strict) {
    return { allowed: false, reason: "missing_origin" };
  }
  return { allowed: true, reason: "origin_header_absent" };
}
