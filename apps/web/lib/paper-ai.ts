import { createHash } from "node:crypto";

import { z } from "zod";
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
  ANSWER_RECOGNIZE_TASK,
  ANSWER_RECOGNIZE_TEMPLATE,
  ANSWER_RECOGNIZE_VERSION,
  AppError,
  KP_RECOMMEND_TASK,
  KP_RECOMMEND_TEMPLATE,
  KP_RECOMMEND_VERSION,
  QUESTION_RECOGNIZE_TASK,
  QUESTION_RECOGNIZE_TEMPLATE,
  QUESTION_RECOGNIZE_VERSION,
  buildAnswerRecognizePrompt,
  buildKpRecommendPrompt,
  buildQuestionRecognizePrompt,
  createAIGateway,
  estimateCostMicros,
  type RecognizedQuestion,
} from "@k12/domain";

import { logger } from "./logger";

const optionSchema = z.object({
  key: z.string().trim().min(1).max(4),
  text: z.string().trim().min(1).max(2000),
});

const knowledgePointSchema = z.object({
  name: z.string().trim().min(1).max(120),
  confidence: z.coerce.number().min(0).max(1).default(0.5),
});

const recognizedQuestionSchema = z.object({
  stem: z.string().trim().min(1).max(20000),
  type: z.enum([
    "single_choice",
    "multi_choice",
    "fill_blank",
    "short_answer",
    "proof",
    "calculation",
  ]),
  options: z.array(optionSchema).max(12).default([]),
  answer: z.string().max(10000).default(""),
  solution: z.string().max(20000).nullable().default(null),
  difficulty: z.coerce.number().int().min(1).max(5).default(3),
  hasFigure: z.boolean().default(false),
  confidence: z.coerce.number().min(0).max(1).default(0.5),
  knowledgePoints: z.array(knowledgePointSchema).max(5).default([]),
  understanding: z.string().max(500).nullable().default(null),
});

const recognizedAnswerSchema = z.object({
  answer: z.string().max(10000).default(""),
  solution: z.string().max(20000).nullable().default(null),
  confidence: z.coerce.number().min(0).max(1).default(0.5),
});

const kpRecommendSchema = z.object({
  knowledgePoints: z.array(knowledgePointSchema).max(5).default([]),
});

export type AIVisionResult<T> = {
  payload: T;
  rawText: string;
  model: string;
  promptVersionId: string | null;
  promptHash: string;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  latencyMs: number;
  retryCount: number;
};

function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function visionSettings() {
  // 视觉模型必须显式配置：Agent Plan 等文本专属 Key 不能回退复用。
  const baseUrl = process.env.AI_VISION_BASE_URL?.trim() ?? "";
  const apiKey = process.env.AI_VISION_API_KEY?.trim() ?? "";
  const model = process.env.AI_VISION_MODEL?.trim() ?? "";
  const configured =
    Boolean(baseUrl && apiKey && model) &&
    apiKey !== "change-me" &&
    model !== "change-me";
  return {
    baseUrl,
    apiKey,
    model,
    configured,
    timeoutMs: numberFromEnv("AI_VISION_TIMEOUT_MS", 90_000),
    maxRetries: numberFromEnv("AI_VISION_MAX_RETRIES", 0),
    maxTokens: numberFromEnv("AI_VISION_MAX_TOKENS", 4096),
    promptMicrosPer1k: numberFromEnv("AI_VISION_PRICE_PROMPT_MICROS_PER_1K", 0),
    completionMicrosPer1k: numberFromEnv(
      "AI_VISION_PRICE_COMPLETION_MICROS_PER_1K",
      0,
    ),
  };
}

export function isVisionConfigured(): boolean {
  return visionSettings().configured;
}

function textSettings() {
  const baseUrl = process.env.AI_BASE_URL?.trim() ?? "";
  const apiKey = process.env.AI_API_KEY?.trim() ?? "";
  const model = process.env.AI_MODEL_FAST?.trim() ?? "";
  return {
    baseUrl,
    apiKey,
    model,
    configured: Boolean(baseUrl && apiKey && model) && apiKey !== "change-me",
    timeoutMs: numberFromEnv("AI_TIMEOUT_MS", 30_000),
    maxRetries: numberFromEnv("AI_MAX_RETRIES", 1),
    maxTokens: 1500,
    promptMicrosPer1k: numberFromEnv("AI_PRICE_PROMPT_MICROS_PER_1K", 0),
    completionMicrosPer1k: numberFromEnv("AI_PRICE_COMPLETION_MICROS_PER_1K", 0),
  };
}

type CompletionSettings = {
  baseUrl: string;
  apiKey: string;
  model: string;
  configured: boolean;
  timeoutMs: number;
  maxRetries: number;
  maxTokens: number;
  promptMicrosPer1k: number;
  completionMicrosPer1k: number;
};

async function loadActivePrompt(
  task: string,
  version: string,
  fallbackTemplate: string,
): Promise<{ id: string | null; template: string }> {
  try {
    const [row] = await contentDb
      .select({ id: promptVersions.id, template: promptVersions.template })
      .from(promptVersions)
      .where(
        and(
          eq(promptVersions.task, task),
          eq(promptVersions.version, version),
          eq(promptVersions.active, true),
        ),
      )
      .limit(1);
    return { id: row?.id ?? null, template: row?.template ?? fallbackTemplate };
  } catch (error) {
    logger.warn({ error, task }, "paper prompt lookup failed");
    return { id: null, template: fallbackTemplate };
  }
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced?.[1] ?? text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("AI 返回内容不是 JSON 对象");
  }
  return JSON.parse(raw.slice(start, end + 1)) as unknown;
}

type RunRecord = {
  task: string;
  feature: string;
  status: "success" | "error" | "timeout" | "blocked";
  model: string;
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
  if (!ctx.orgId || !ctx.userId) return null;
  try {
    return await withTenant(ctx, async (tx) => {
      const [inserted] = await tx
        .insert(aiRuns)
        .values({
          orgId: ctx.orgId,
          userId: ctx.userId,
          task: record.task,
          model: record.model,
          provider: "openai-compatible",
          promptVersionId: record.promptVersionId,
          promptHash: record.promptHash,
          parameters: {
            timeoutMs: visionSettings().timeoutMs,
          },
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
      if (record.status === "success") {
        await tx.insert(usageLedger).values({
          orgId: ctx.orgId,
          userId: ctx.userId,
          feature: record.feature,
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
  } catch (error) {
    logger.warn({ error }, "paper ai run record failed");
    return null;
  }
}

function providerError(error: unknown): { status: RunRecord["status"]; message: string } {
  if (error instanceof AIGatewayError) {
    return {
      status: error.code === "AI_TIMEOUT" ? "timeout" : "error",
      message: error.message,
    };
  }
  return {
    status: "error",
    message: error instanceof Error ? error.message : "AI 调用失败",
  };
}

async function completeAndParse<T>(input: {
  ctx: TenantContext;
  task: string;
  feature: string;
  version: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  settings: CompletionSettings;
  build: (template: string) => {
    system: string;
    user: string;
    imageDataUrls?: readonly string[];
  };
  fallbackTemplate: string;
  responseFormat?: "json_object";
}): Promise<AIVisionResult<T>> {
  const settings = input.settings;
  if (!settings.configured) {
    throw new AppError(
      "AI_UNAVAILABLE",
      "AI 模型未配置，请检查 AI_VISION_* 或 AI_* 环境变量",
      503,
    );
  }

  const prompt = await loadActivePrompt(
    input.task,
    input.version,
    input.fallbackTemplate,
  );
  const built = input.build(prompt.template);
  const promptHash = createHash("sha256")
    .update(`${built.system}\n${built.user}`)
    .digest("hex");
  const gateway = createAIGateway(
    {
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      timeoutMs: settings.timeoutMs,
      maxRetries: settings.maxRetries,
      failureThreshold: 3,
      cooldownMs: 30_000,
    },
    {},
  );

  const imageParts = (built.imageDataUrls ?? []).map((url) => ({
    type: "image_url" as const,
    image_url: { url, detail: "high" as const },
  }));

  const startedAt = Date.now();
  try {
    const completion = await gateway.complete({
      messages: [
        { role: "system", content: built.system },
        {
          role: "user",
          content: [
            { type: "text", text: built.user },
            ...imageParts,
          ],
        },
      ],
      temperature: 0.1,
      maxTokens: settings.maxTokens,
      responseFormat: input.responseFormat ?? "json_object",
    });

    let parsed: T;
    let rawText = completion.text;
    try {
      parsed = input.schema.parse(extractJson(rawText));
    } catch (firstError) {
      // 一次低成本 JSON 修复：不带图片，只要求模型把原文改成严格 JSON。
      const repaired = await gateway.complete({
        messages: [
          {
            role: "system",
            content:
              "你是 JSON 修复器。把用户给出的内容修复为严格 JSON，只输出 JSON，不要解释。",
          },
          {
            role: "user",
            content: `目标字段结构以原始输出为准，请修复为合法 JSON：\n${rawText.slice(0, 12000)}`,
          },
        ],
        temperature: 0,
        maxTokens: settings.maxTokens,
        responseFormat: "json_object",
      });
      rawText = repaired.text;
      parsed = input.schema.parse(extractJson(rawText));
    }

    const promptTokens = completion.promptTokens;
    const completionTokens = completion.completionTokens;
    const costMicros = estimateCostMicros({
      promptTokens,
      completionTokens,
      promptMicrosPer1k: settings.promptMicrosPer1k,
      completionMicrosPer1k: settings.completionMicrosPer1k,
    });

    await recordRun(input.ctx, {
      task: input.task,
      feature: input.feature,
      status: "success",
      model: completion.model,
      promptVersionId: prompt.id,
      promptHash,
      retryCount: completion.retryCount,
      latencyMs: Date.now() - startedAt,
      promptTokens,
      completionTokens,
      costMicros,
      input: { user: built.user, images: imageParts.length },
      output: parsed,
      error: null,
      providerResponseId: completion.providerResponseId,
    });

    return {
      payload: parsed,
      rawText,
      model: completion.model,
      promptVersionId: prompt.id,
      promptHash,
      promptTokens,
      completionTokens,
      costMicros,
      latencyMs: completion.latencyMs,
      retryCount: completion.retryCount,
    };
  } catch (error) {
    const failure = providerError(error);
    await recordRun(input.ctx, {
      task: input.task,
      feature: input.feature,
      status: failure.status,
      model: settings.model,
      promptVersionId: prompt.id,
      promptHash,
      retryCount: 0,
      latencyMs: Date.now() - startedAt,
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      input: { user: built.user, images: imageParts.length },
      output: null,
      error: failure.message,
      providerResponseId: null,
    });
    if (error instanceof AppError) throw error;
    if (error instanceof AIGatewayError) {
      throw new AppError(
        error.code === "AI_TIMEOUT" ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
        failure.message,
        error.code === "AI_TIMEOUT" ? 504 : 502,
      );
    }
    if (error instanceof z.ZodError) {
      throw new AppError(
        "AI_UNAVAILABLE",
        "AI 返回结构不合法，请重试或手动录入",
        502,
        error.flatten(),
      );
    }
    throw new AppError("AI_UNAVAILABLE", failure.message, 502);
  }
}

export type RecognizedAnswer = {
  answer: string;
  solution: string | null;
  confidence: number;
};

export type KpRecommendation = {
  knowledgePoints: Array<{ name: string; confidence: number }>;
};

export async function recognizeQuestionImage(input: {
  ctx: TenantContext;
  subjectName: string;
  grade: number;
  imageDataUrl: string;
  answerImageDataUrl?: string | null;
}): Promise<AIVisionResult<RecognizedQuestion>> {
  const hasAnswer = Boolean(input.answerImageDataUrl);
  return completeAndParse<RecognizedQuestion>({
    ctx: input.ctx,
    task: QUESTION_RECOGNIZE_TASK,
    feature: "paper_question_recognize",
    version: QUESTION_RECOGNIZE_VERSION,
    schema: recognizedQuestionSchema,
    settings: visionSettings(),
    fallbackTemplate: QUESTION_RECOGNIZE_TEMPLATE,
    responseFormat: "json_object",
    build: (template) => {
      const prompt = buildQuestionRecognizePrompt({
        subjectName: input.subjectName,
        grade: input.grade,
        hasAnswerRegion: hasAnswer,
      });
      return {
        system: template || prompt.system,
        user: prompt.user,
        imageDataUrls: [
          input.imageDataUrl,
          ...(input.answerImageDataUrl ? [input.answerImageDataUrl] : []),
        ],
      };
    },
  });
}

export async function recognizeAnswerImage(input: {
  ctx: TenantContext;
  subjectName: string;
  grade: number;
  imageDataUrl: string;
}): Promise<AIVisionResult<RecognizedAnswer>> {
  return completeAndParse<RecognizedAnswer>({
    ctx: input.ctx,
    task: ANSWER_RECOGNIZE_TASK,
    feature: "paper_answer_recognize",
    version: ANSWER_RECOGNIZE_VERSION,
    schema: recognizedAnswerSchema,
    settings: visionSettings(),
    fallbackTemplate: ANSWER_RECOGNIZE_TEMPLATE,
    responseFormat: "json_object",
    build: (template) => {
      const prompt = buildAnswerRecognizePrompt({
        subjectName: input.subjectName,
        grade: input.grade,
      });
      return {
        system: template || prompt.system,
        user: prompt.user,
        imageDataUrls: [input.imageDataUrl],
      };
    },
  });
}

export async function recommendKnowledgePoints(input: {
  ctx: TenantContext;
  questionStem: string;
  candidates: ReadonlyArray<{ id: string; name: string; chapter?: string | null }>;
}): Promise<AIVisionResult<KpRecommendation>> {
  const settings = textSettings();
  if (!settings.configured) {
    return {
      payload: { knowledgePoints: [] },
      rawText: "",
      model: "unconfigured",
      promptVersionId: null,
      promptHash: "",
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      latencyMs: 0,
      retryCount: 0,
    };
  }
  return completeAndParse<KpRecommendation>({
    ctx: input.ctx,
    task: KP_RECOMMEND_TASK,
    feature: "paper_kp_recommend",
    version: KP_RECOMMEND_VERSION,
    schema: kpRecommendSchema,
    settings,
    fallbackTemplate: KP_RECOMMEND_TEMPLATE,
    responseFormat: "json_object",
    build: (template) => {
      const prompt = buildKpRecommendPrompt({
        questionStem: input.questionStem,
        candidates: input.candidates,
      });
      return {
        system: template || prompt.system,
        user: prompt.user,
      };
    },
  });
}
