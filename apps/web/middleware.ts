import { NextResponse, type NextRequest } from "next/server";

import { evaluateCsrf } from "./lib/csrf";
import { SESSION_COOKIE } from "./lib/session-cookie";

/**
 * 对所有带会话 Cookie 的写请求做同源校验（A-01）。
 * 无 Cookie 的服务间调用（DeepTutor HMAC、内部令牌）不受影响。
 */
export function middleware(request: NextRequest): NextResponse {
  const allowedOrigins = (process.env.APP_URL ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const decision = evaluateCsrf({
    method: request.method,
    hasSessionCookie: request.cookies.has(SESSION_COOKIE),
    origin: request.headers.get("origin"),
    secFetchSite: request.headers.get("sec-fetch-site"),
    host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    allowedOrigins,
    strict: process.env.AUTH_CSRF_STRICT === "true",
  });

  if (decision.allowed) return NextResponse.next();

  return NextResponse.json(
    {
      code: "FORBIDDEN",
      message: "跨站请求被拒绝",
      reason: decision.reason,
    },
    { status: 403 },
  );
}

export const config = {
  matcher: ["/api/:path*"],
};
