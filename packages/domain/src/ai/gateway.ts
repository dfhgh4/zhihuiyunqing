/**
 * M1-7 AI 网关：OpenAI 兼容的最小调用层。
 *
 * 只负责「把一次补全发出去并拿回文本」：8 秒超时、1 次重试、连续失败熔断。
 * Prompt、成本、落库都在应用层，网关保持可注入 fetch/时钟，便于单测。
 */

export type AIGatewayConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 单次调用预算，默认 8000ms（M1-7 验收）。 */
  timeoutMs?: number;
  /** 失败后的额外尝试次数，默认 1。 */
  maxRetries?: number;
  /** 连续失败多少次后熔断，默认 5。 */
  failureThreshold?: number;
  /** 熔断持续时间，默认 60s。 */
  cooldownMs?: number;
};

export type AIChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export type AIChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | readonly AIChatContentPart[];
};

export type AICompletionRequest = {
  messages: readonly AIChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** OpenAI 兼容的 response_format，用于强制 JSON 输出。 */
  responseFormat?: "json_object";
};

export type AICompletion = {
  text: string;
  model: string;
  providerResponseId: string | null;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  /** 实际发生的重试次数（0 表示第一次就成功）。 */
  retryCount: number;
};

export type AIGatewayErrorCode = "AI_TIMEOUT" | "AI_UNAVAILABLE" | "AI_PROVIDER_ERROR";

export class AIGatewayError extends Error {
  readonly code: AIGatewayErrorCode;
  readonly status: number | null;
  readonly retryCount: number;

  constructor(
    code: AIGatewayErrorCode,
    message: string,
    options: { status?: number | null; retryCount?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AIGatewayError";
    this.code = code;
    this.status = options.status ?? null;
    this.retryCount = options.retryCount ?? 0;
  }
}

export type AIGatewayDependencies = {
  fetchImpl?: typeof fetch;
  now?: () => number;
};

export function isAIGatewayConfigured(
  config: Pick<AIGatewayConfig, "baseUrl" | "apiKey" | "model">,
): boolean {
  return Boolean(
    config.baseUrl.trim() && config.apiKey.trim() && config.model.trim(),
  );
}

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_FAILURE_THRESHOLD = 5;
const DEFAULT_COOLDOWN_MS = 60_000;

type ChatCompletionPayload = {
  id?: unknown;
  model?: unknown;
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : 0;
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function createAIGateway(
  config: AIGatewayConfig,
  dependencies: AIGatewayDependencies = {},
) {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const now = dependencies.now ?? Date.now;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = Math.max(0, config.maxRetries ?? DEFAULT_MAX_RETRIES);
  const failureThreshold = Math.max(1, config.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD);
  const cooldownMs = Math.max(0, config.cooldownMs ?? DEFAULT_COOLDOWN_MS);
  const endpoint = `${config.baseUrl.trim().replace(/\/+$/, "")}/chat/completions`;

  let consecutiveFailures = 0;
  let openUntil = 0;

  async function complete(request: AICompletionRequest): Promise<AICompletion> {
    if (!isAIGatewayConfigured(config)) {
      throw new AIGatewayError("AI_UNAVAILABLE", "AI 网关未配置");
    }
    if (now() < openUntil) {
      throw new AIGatewayError("AI_UNAVAILABLE", "AI 网关已熔断，稍后再试");
    }

    let lastError: AIGatewayError | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const startedAt = now();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(
            new AIGatewayError("AI_TIMEOUT", `AI 调用超过 ${timeoutMs}ms`, {
              retryCount: attempt,
            }),
          );
        }, timeoutMs + 10);
      });
      try {
        const response = await Promise.race([
          fetchImpl(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${config.apiKey.trim()}`,
            },
            body: JSON.stringify({
              model: config.model.trim(),
              messages: request.messages,
              stream: false,
              ...(request.temperature === undefined
                ? {}
                : { temperature: request.temperature }),
              ...(request.maxTokens === undefined
                ? {}
                : { max_tokens: request.maxTokens }),
              ...(request.responseFormat === undefined
                ? {}
                : { response_format: { type: request.responseFormat } }),
            }),
            signal: controller.signal,
          }),
          timeout,
        ]);

        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 500);
          const error = new AIGatewayError(
            "AI_PROVIDER_ERROR",
            `AI 供应商返回 ${response.status}${detail ? `：${detail}` : ""}`,
            { status: response.status, retryCount: attempt },
          );
          if (retryableStatus(response.status) && attempt < maxRetries) {
            lastError = error;
            continue;
          }
          throw error;
        }

        const payload = (await response.json()) as ChatCompletionPayload;
        const text = payload.choices?.[0]?.message?.content;
        if (typeof text !== "string" || text.trim().length === 0) {
          const error = new AIGatewayError("AI_PROVIDER_ERROR", "AI 返回内容为空", {
            status: response.status,
            retryCount: attempt,
          });
          if (attempt < maxRetries) {
            lastError = error;
            continue;
          }
          throw error;
        }

        consecutiveFailures = 0;
        openUntil = 0;
        return {
          text: text.trim(),
          model:
            typeof payload.model === "string" && payload.model.trim()
              ? payload.model
              : config.model.trim(),
          providerResponseId:
            typeof payload.id === "string" && payload.id.trim() ? payload.id : null,
          promptTokens: tokenCount(payload.usage?.prompt_tokens),
          completionTokens: tokenCount(payload.usage?.completion_tokens),
          latencyMs: Math.max(0, now() - startedAt),
          retryCount: attempt,
        };
      } catch (error) {
        if (error instanceof AIGatewayError) {
          // 非可重试的 4xx 已经抛出；走到这里说明还有重试预算。
          if (attempt < maxRetries && !(error.status !== null && !retryableStatus(error.status))) {
            lastError = error;
            continue;
          }
          lastError = error;
          break;
        }
        if (timedOut || controller.signal.aborted) {
          lastError = new AIGatewayError("AI_TIMEOUT", `AI 调用超过 ${timeoutMs}ms`, {
            retryCount: attempt,
            cause: error,
          });
          if (attempt < maxRetries) continue;
          break;
        }
        lastError = new AIGatewayError(
          "AI_PROVIDER_ERROR",
          error instanceof Error ? error.message : "AI 调用失败",
          { retryCount: attempt, cause: error },
        );
        if (attempt < maxRetries) continue;
        break;
      } finally {
        clearTimeout(timer);
        if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      }
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= failureThreshold) {
      openUntil = now() + cooldownMs;
      consecutiveFailures = 0;
    }
    throw (
      lastError ??
      new AIGatewayError("AI_PROVIDER_ERROR", "AI 调用失败", { retryCount: maxRetries })
    );
  }

  return {
    complete,
    /** 测试与健康检查用：当前是否处于熔断。 */
    isCircuitOpen: () => now() < openUntil,
  };
}

export type AIGateway = ReturnType<typeof createAIGateway>;

/**
 * 按每 1K token 单价估算成本（micros）。单价由部署配置，默认 0 表示不声明成本。
 */
export function estimateCostMicros(input: {
  promptTokens: number;
  completionTokens: number;
  promptMicrosPer1k: number;
  completionMicrosPer1k: number;
}): number {
  const cost =
    (input.promptTokens / 1000) * input.promptMicrosPer1k +
    (input.completionTokens / 1000) * input.completionMicrosPer1k;
  return Number.isFinite(cost) ? Math.max(0, Math.round(cost)) : 0;
}
