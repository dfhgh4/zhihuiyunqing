import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  aiRuns,
  contentDb,
  promptVersions,
  usageLedger,
  withTenant,
  type TenantContext,
} from "@k12/db";
import {
  AIGatewayError,
  DIAGNOSIS_EXPLAIN_TASK,
  DIAGNOSIS_EXPLAIN_TEMPLATE,
  DIAGNOSIS_EXPLAIN_VERSION,
  buildDiagnosisExplainPrompt,
  createAIGateway,
  estimateCostMicros,
  fallbackDiagnosisExplanation,
  isAIGatewayConfigured,
  type DiagnosisExplainFacts,
} from "@k12/domain";

import { logger } from "./logger";

export const AI_EXPLAIN_FEATURE = "diagnosis_explain";

export type DiagnosisExplainResult = {
  explanation: string;
  degraded: boolean;
  reason: string | null;
  aiRunId: string | null;
  model: string | null;
  costMicros: number;
};

function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function aiSettings() {
  const baseUrl = process.env.AI_BASE_URL?.trim() ?? "";
  const apiKey = process.env.AI_API_KEY?.trim() ?? "";
  const model = process.env.AI_MODEL_FAST?.trim() ?? "";
  // 模板占位值不当成真实配置，避免把 change-me 发到上游。
  const configured =
    isAIGatewayConfigured({ baseUrl, apiKey, model }) && apiKey !== "change-me";
  return {
    baseUrl,
    apiKey,
    model,
    configured,
    timeoutMs: numberFromEnv("AI_TIMEOUT_MS", 8_000),
    maxRetries: numberFromEnv("AI_MAX_RETRIES", 1),
    failureThreshold: Math.max(1, numberFromEnv("AI_CIRCUIT_FAILURES", 5)),
    cooldownMs: numberFromEnv("AI_CIRCUIT_COOLDOWN_MS", 60_000),
    promptMicrosPer1k: numberFromEnv("AI_PRICE_PROMPT_MICROS_PER_1K", 0),
    completionMicrosPer1k: numberFromEnv("AI_PRICE_COMPLETION_MICROS_PER_1K", 0),
  };
}

async function loadPromptVersion(): Promise<{
  id: string;
  template: string;
} | null> {
  const [row] = await contentDb
    .select({
      id: promptVersions.id,
      template: promptVersions.template,
    })
    .from(promptVersions)
    .where(
      and(
        eq(promptVersions.task, DIAGNOSIS_EXPLAIN_TASK),
        eq(promptVersions.version, DIAGNOSIS_EXPLAIN_VERSION),
        eq(promptVersions.active, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

type RunRecord = {
  status: "success" | "error" | "timeout" | "blocked";
  model: string;
  provider: string;
  promptVersionId: string | null;
  promptHash: string;
  retryCount: number;
  latencyMs: number | null;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  input: unknown;
  output: unknown;
  error: string | null;
  providerResponseId: string | null;
};

async function recordRun(
  ctx: TenantContext,
  record: RunRecord,
): Promise<string | null> {
  return withTenant(ctx, async (tx) => {
    const [inserted] = await tx
      .insert(aiRuns)
      .values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        task: DIAGNOSIS_EXPLAIN_TASK,
        model: record.model,
        provider: record.provider,
        promptVersionId: record.promptVersionId,
        promptHash: record.promptHash,
        parameters: { timeoutMs: aiSettings().timeoutMs },
        providerResponseId: record.providerResponseId,
        retryCount: record.retryCount,
        fallbackChain: [],
        input: record.input,
        output: record.output,
        status: record.status,
        latencyMs: record.latencyMs,
        promptTokens: record.promptTokens,
        completionTokens: record.completionTokens,
        costMicros: record.costMicros,
        error: record.error,
      })
      .returning({ id: aiRuns.id });
    if (!inserted) return null;

    // 只有成功调用才结算成本；失败/熔断不写用量，避免虚增账单。
    if (record.status === "success") {
      await tx.insert(usageLedger).values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        feature: AI_EXPLAIN_FEATURE,
        model: record.model,
        promptTokens: record.promptTokens,
        completionTokens: record.completionTokens,
        costMicros: record.costMicros,
        status: "settled",
        refType: "ai_run",
        refId: inserted.id,
      });
    }
    return inserted.id;
  });
}

/**
 * M1-7 诊断解释：AI 只解释规则结果。
 * 网关未配置、超时、熔断或上游报错时返回模板解释（degraded=true），
 * 不抛错、不阻塞诊断主流程。
 */
export async function explainDiagnosisWithAI(
  ctx: TenantContext,
  facts: DiagnosisExplainFacts,
): Promise<DiagnosisExplainResult> {
  const fallback = fallbackDiagnosisExplanation(facts);
  const prompt = buildDiagnosisExplainPrompt(facts);
  const promptHash = createHash("sha256")
    .update(`${prompt.system}\n${prompt.user}`)
    .digest("hex");
  const settings = aiSettings();
  const version = await loadPromptVersion().catch((error) => {
    logger.warn({ error }, "ai prompt version lookup failed");
    return null;
  });

  if (!version) {
    const aiRunId = await recordRun(ctx, {
      status: "blocked",
      model: settings.model || "unconfigured",
      provider: "none",
      promptVersionId: null,
      promptHash,
      retryCount: 0,
      latencyMs: null,
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      input: { user: prompt.user },
      output: null,
      error: "prompt_version_missing",
      providerResponseId: null,
    }).catch(() => null);
    return {
      explanation: fallback,
      degraded: true,
      reason: "prompt_version_missing",
      aiRunId,
      model: null,
      costMicros: 0,
    };
  }

  if (!settings.configured) {
    const aiRunId = await recordRun(ctx, {
      status: "blocked",
      model: settings.model || "unconfigured",
      provider: "none",
      promptVersionId: version.id,
      promptHash,
      retryCount: 0,
      latencyMs: null,
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      input: { user: prompt.user },
      output: null,
      error: "ai_not_configured",
      providerResponseId: null,
    }).catch(() => null);
    return {
      explanation: fallback,
      degraded: true,
      reason: "ai_not_configured",
      aiRunId,
      model: null,
      costMicros: 0,
    };
  }

  const gateway = createAIGateway({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    timeoutMs: settings.timeoutMs,
    maxRetries: settings.maxRetries,
    failureThreshold: settings.failureThreshold,
    cooldownMs: settings.cooldownMs,
  });

  try {
    const completion = await gateway.complete({
      messages: [
        { role: "system", content: version.template || DIAGNOSIS_EXPLAIN_TEMPLATE },
        { role: "user", content: prompt.user },
      ],
      temperature: 0.2,
      maxTokens: 240,
    });
    const costMicros = estimateCostMicros({
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      promptMicrosPer1k: settings.promptMicrosPer1k,
      completionMicrosPer1k: settings.completionMicrosPer1k,
    });
    const aiRunId = await recordRun(ctx, {
      status: "success",
      model: completion.model,
      provider: "openai-compatible",
      promptVersionId: version.id,
      promptHash,
      retryCount: completion.retryCount,
      latencyMs: completion.latencyMs,
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      costMicros,
      input: { user: prompt.user },
      output: { text: completion.text },
      error: null,
      providerResponseId: completion.providerResponseId,
    }).catch((error) => {
      logger.warn({ error }, "ai run record failed");
      return null;
    });
    return {
      explanation: completion.text,
      degraded: false,
      reason: null,
      aiRunId,
      model: completion.model,
      costMicros,
    };
  } catch (error) {
    const gatewayError =
      error instanceof AIGatewayError
        ? error
        : new AIGatewayError("AI_PROVIDER_ERROR", "AI 调用失败", { cause: error });
    const status =
      gatewayError.code === "AI_TIMEOUT"
        ? "timeout"
        : gatewayError.code === "AI_UNAVAILABLE"
          ? "blocked"
          : "error";
    logger.warn(
      { code: gatewayError.code, status: gatewayError.status },
      "diagnosis explain degraded to template",
    );
    const aiRunId = await recordRun(ctx, {
      status,
      model: settings.model,
      provider: "openai-compatible",
      promptVersionId: version.id,
      promptHash,
      retryCount: gatewayError.retryCount,
      latencyMs: settings.timeoutMs,
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      input: { user: prompt.user },
      output: null,
      error: gatewayError.message.slice(0, 500),
      providerResponseId: null,
    }).catch(() => null);
    return {
      explanation: fallback,
      degraded: true,
      reason: gatewayError.code.toLowerCase(),
      aiRunId,
      model: settings.model,
      costMicros: 0,
    };
  }
}
