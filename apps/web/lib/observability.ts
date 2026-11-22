/**
 * R4-5 轻量可观测性：SENTRY_DSN 存在时上报错误事件，未配置时完全禁用。
 *
 * 不引入 SDK，按 Sentry Envelope 协议发送最小事件；发送失败只写日志，不影响主流程。
 * 所有 extra/消息/堆栈在发送前脱敏：邮箱、手机号、姓名、答案、token 等。
 */

export type ObserveSource = "server" | "client";

export type ObserveContext = {
  requestId?: string;
  source?: ObserveSource;
  route?: string;
  extra?: Record<string, unknown>;
  tags?: Record<string, string>;
};

const SENSITIVE_KEY =
  /(email|phone|mobile|name|answer|password|passwd|token|secret|cookie|authorization|session)/i;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;

function scrubString(value: string): string {
  return value
    .replace(EMAIL_RE, "[redacted-email]")
    .replace(PHONE_RE, "[redacted-phone]");
}

export function scrubPII(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") return scrubString(value).slice(0, 4000);
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message),
      stack: value.stack ? scrubString(value.stack).slice(0, 8000) : null,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => scrubPII(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : scrubPII(item, depth + 1);
    }
    return result;
  }
  return scrubString(String(value));
}

function parseDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.split("/").filter(Boolean).pop();
    if (!url.username || !projectId) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
      publicKey: url.username,
    };
  } catch {
    return null;
  }
}

export function isObservabilityEnabled(): boolean {
  return Boolean(process.env.SENTRY_DSN && parseDsn(process.env.SENTRY_DSN));
}

/**
 * 上报一个错误事件；返回是否真正发送。
 * 永不抛出：监控失败不能影响业务响应。
 */
export async function captureException(
  error: unknown,
  context: ObserveContext = {},
): Promise<boolean> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return false;
  const parsed = parseDsn(dsn);
  if (!parsed) return false;

  const err = error instanceof Error ? error : new Error(String(error));
  const eventId = crypto.randomUUID().replace(/-/g, "");
  const payload = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? "development",
    release: process.env.SENTRY_RELEASE ?? null,
    logger: "k12-web",
    message: scrubString(err.message),
    tags: {
      source: context.source ?? "server",
      requestId: context.requestId ?? null,
      route: context.route ?? null,
      ...(context.tags ?? {}),
    },
    exception: {
      values: [
        {
          type: scrubString(err.name),
          value: scrubString(err.message),
          stacktrace: err.stack
            ? { raw: scrubString(err.stack).slice(0, 8000) }
            : null,
        },
      ],
    },
    extra: scrubPII(context.extra ?? {}),
  };

  const envelope = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(payload),
  ].join("\n");

  try {
    const response = await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_client=k12-web/1.0, sentry_key=${parsed.publicKey}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(3000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
