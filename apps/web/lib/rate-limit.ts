/**
 * 进程内固定窗口限流（A-01）。
 *
 * 用于 OTP 发送等无会话端点的 IP 维度兜底；多实例/多进程部署时
 * 仍需在网关或共享存储（Redis）上做全局限流。
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

/** 返回 true 表示允许本次请求；false 表示触发限流。 */
export function consumeFixedWindow(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) {
      for (const [existingKey, existing] of buckets) {
        if (existing.resetAt <= now) buckets.delete(existingKey);
      }
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/**
 * 从反向代理头解析客户端 IP；缺失时返回 null（不参与 IP 限流）。
 * 取 X-Forwarded-For 的最后一跳，避免客户端伪造最左侧地址绕过限流；
 * 前提是反向代理会追加/覆盖该头，且应用不直接暴露在公网。
 */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const last = forwarded?.[forwarded.length - 1];
  if (last) return last;
  const real = headers.get("x-real-ip")?.trim();
  return real && real.length > 0 ? real : null;
}
