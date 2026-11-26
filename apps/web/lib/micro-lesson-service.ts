import { and, eq, inArray } from "drizzle-orm";

import {
  aiRuns,
  contentChunks,
  contentDb,
  db,
  knowledgePoints,
  withTenant,
  type TenantContext,
} from "@k12/db";
import {
  createAIGateway,
  isAIGatewayConfigured,
} from "@k12/domain";

import { createContentItem, type ContentBlock } from "./content-service";

export type MicroLessonInput = {
  title: string;
  subjectId: string;
  knowledgePointId: string;
  sectionId?: string;
  requirement?: string;
};

type GeneratedSection = { heading: string; body: string };

function templateSections(input: {
  kpName: string;
  kpChapter: string | null;
  snippets: string[];
  requirement?: string;
}): GeneratedSection[] {
  const source = input.snippets.length > 0 ? input.snippets.join("\n\n") : "教材正文暂未解析，请以课标与知识点说明为准。";
  return [
    {
      heading: "学习目标",
      body: `理解「${input.kpName}」的核心概念，能在典型情境中识别并应用。`,
    },
    {
      heading: "情境导入",
      body: input.requirement?.trim()
        ? input.requirement.trim()
        : `从${input.kpChapter ?? "本单元"}的一个生活现象出发，提出可探究的问题。`,
    },
    {
      heading: "核心讲解",
      body: source.slice(0, 1200),
    },
    {
      heading: "例题与练习",
      body: `围绕「${input.kpName}」设计一道基础题和一道变式题，先独立完成，再对照解析。`,
    },
    {
      heading: "小结",
      body: `用自己的话复述「${input.kpName}」的关键步骤，并记录仍不确定的地方。`,
    },
  ];
}

function parseAiSections(text: string): GeneratedSection[] | null {
  const cleaned = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  try {
    const parsed = JSON.parse(cleaned) as { sections?: Array<{ heading?: unknown; body?: unknown }> };
    if (!Array.isArray(parsed.sections)) return null;
    const sections = parsed.sections
      .map((section) => ({
        heading: String(section.heading ?? "").trim(),
        body: String(section.body ?? "").trim(),
      }))
      .filter((section) => section.heading && section.body);
    return sections.length >= 3 ? sections : null;
  } catch {
    return null;
  }
}

function blocksFromSections(sections: GeneratedSection[]): ContentBlock[] {
  return sections.map((section) => ({
    type: "text" as const,
    text: `## ${section.heading}\n${section.body}`,
  }));
}

export async function generateMicroLessonDraft(
  ctx: TenantContext,
  input: MicroLessonInput,
): Promise<{
  contentId: string;
  title: string;
  degraded: boolean;
  reason: string | null;
  model: string | null;
  sections: number;
  knowledgePointName: string;
  preview: Array<{ heading: string; body: string }>;
}> {
  const [kp] = await contentDb
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
      subjectId: knowledgePoints.subjectId,
    })
    .from(knowledgePoints)
    .where(and(eq(knowledgePoints.id, input.knowledgePointId), eq(knowledgePoints.subjectId, input.subjectId)))
    .limit(1);
  if (!kp) {
    throw new Error("知识点不存在或不属于该学科");
  }

  const snippets = input.sectionId
    ? (
        await contentDb
          .select({ content: contentChunks.content })
          .from(contentChunks)
          .where(eq(contentChunks.sectionId, input.sectionId))
          .limit(4)
      ).map((row) => row.content)
    : [];

  let sections = templateSections({
    kpName: kp.name,
    kpChapter: kp.chapter,
    snippets,
    requirement: input.requirement,
  });
  let degraded = true;
  let reason: string | null = "AI_NOT_CONFIGURED";
  let model: string | null = null;
  let aiStatus = "blocked";
  let aiInput: unknown = null;
  let aiOutput: unknown = null;
  let promptTokens = 0;
  let completionTokens = 0;
  let latencyMs: number | null = null;
  let errorText: string | null = null;

  const baseUrl = process.env.AI_BASE_URL?.trim() ?? "";
  const apiKey = process.env.AI_API_KEY?.trim() ?? "";
  const aiModel = process.env.AI_MODEL_FAST?.trim() ?? "";
  if (isAIGatewayConfigured({ baseUrl, apiKey, model: aiModel }) && apiKey !== "change-me") {
    const gateway = createAIGateway(
      {
        baseUrl,
        apiKey,
        model: aiModel,
        timeoutMs: Number(process.env.AI_MICRO_LESSON_TIMEOUT_MS ?? 15000),
        maxRetries: 1,
      },
      {},
    );
    const prompt = `请为初中${kp.name}设计一份微课草稿，输出严格 JSON：
{"sections":[{"heading":"学习目标","body":"..."},{"heading":"情境导入","body":"..."},{"heading":"核心讲解","body":"..."},{"heading":"例题与练习","body":"..."},{"heading":"小结","body":"..."}]}
知识点：${kp.name}
章节：${kp.chapter ?? "未标注"}
教材片段：${snippets.join("\n").slice(0, 3000) || "无"}
用户要求：${input.requirement ?? "无"}
要求：语言适合初中生，不编造教材原文，不输出 Markdown 代码块。`;
    aiInput = { knowledgePointId: kp.id, prompt };
    const started = Date.now();
    try {
      const completion = await gateway.complete({
        messages: [
          { role: "system", content: "你是初中教研员，只输出可审核的微课草稿 JSON。" },
          { role: "user", content: prompt },
        ],
        temperature: 0.4,
        maxTokens: 1800,
      });
      latencyMs = Date.now() - started;
      promptTokens = completion.promptTokens;
      completionTokens = completion.completionTokens;
      aiOutput = { text: completion.text };
      const parsed = parseAiSections(completion.text);
      if (parsed) {
        sections = parsed;
        degraded = false;
        reason = null;
        model = completion.model;
        aiStatus = "success";
      } else {
        reason = "AI_OUTPUT_INVALID";
        errorText = "AI 输出不是可解析的 JSON";
        aiStatus = "error";
      }
    } catch (error) {
      latencyMs = Date.now() - started;
      reason = "AI_CALL_FAILED";
      errorText = error instanceof Error ? error.message.slice(0, 300) : "AI 调用失败";
      aiStatus = "error";
    }
  }

  const content = await withTenant(ctx, (tx) =>
    createContentItem(tx, ctx, {
      title: input.title,
      type: "micro_lesson",
      description: `AI 微课草稿：${kp.name}`,
      visibility: "org",
      source: "ai",
      subjectId: input.subjectId,
      knowledgePointIds: [kp.id],
      blocks: blocksFromSections(sections),
    }),
  );

  await db.insert(aiRuns).values({
    orgId: ctx.orgId,
    userId: ctx.userId,
    task: "micro_lesson_generate",
    model: model ?? aiModel ?? "template",
    provider: model ? "openai-compatible" : "template",
    parameters: { knowledgePointId: kp.id, sectionId: input.sectionId ?? null },
    input: aiInput,
    output: aiOutput ?? { sections },
    status: aiStatus,
    latencyMs,
    promptTokens,
    completionTokens,
    error: errorText,
  });

  return {
    contentId: content.id,
    title: content.title,
    degraded,
    reason,
    model,
    sections: sections.length,
    knowledgePointName: kp.name,
    preview: sections,
  };
}
