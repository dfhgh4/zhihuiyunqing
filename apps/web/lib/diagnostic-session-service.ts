import { and, asc, desc, eq, inArray, isNotNull, notInArray } from "drizzle-orm";

import {
  attempts,
  contentDb,
  diagnosticSessionItems,
  diagnosticSessions,
  knowledgePoints,
  mastery,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  AUTO_GRADABLE_QUESTION_TYPES,
  SESSION_MAX_ITEMS,
  decideNextSessionAction,
  masteryStateLabel,
  normalizeSessionTargets,
  sessionCoverageNote,
  sessionMasteryState,
  sessionStateLabel,
  type SessionTerminationReason,
} from "@k12/domain";

import { createGradedAttempt } from "./attempt-service";
import { GRAPH_VERSION } from "./diagnosis-service";
import { isSubjectEnabled } from "./features";
import { studentVisibleQuestionCondition } from "./question-visibility";

const SESSION_ALGORITHM_VERSION = "session-v1";

type SessionRow = typeof diagnosticSessions.$inferSelect;
type SessionItemRow = typeof diagnosticSessionItems.$inferSelect;

export type DiagnosticQuestion = {
  id: string;
  stem: string;
  type: string;
  options: unknown;
  difficulty: number;
  figureSvg: string | null;
};

export type DiagnosticSessionItemView = {
  id: string;
  questionId: string;
  knowledgePointId: string;
  knowledgePointName: string;
  sequence: number;
  prerequisiteDepth: number;
  selectionReason: string;
  state: string;
  result: string | null;
  answeredAt: string | null;
  question: DiagnosticQuestion;
};

export type DiagnosticSessionView = {
  session: {
    id: string;
    subjectId: string;
    targetKpIds: string[];
    targetKpNames: string[];
    state: string;
    maxItems: number;
    answeredCount: number;
    prerequisiteItems: number;
    prerequisiteDepthReached: number;
    terminationReason: string | null;
    algorithmVersion: string;
    graphVersion: string | null;
    startedAt: string;
    endedAt: string | null;
  };
  items: DiagnosticSessionItemView[];
  current: DiagnosticSessionItemView | null;
  progress: { answered: number; max: number; percent: number };
};

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

async function getKnowledgePoints(kpIds: readonly string[]) {
  if (kpIds.length === 0) return [];
  return contentDb
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      subjectId: knowledgePoints.subjectId,
    })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.id, [...kpIds]));
}

async function pickQuestionForKp(
  kpId: string,
  subjectId: string,
  excludeQuestionIds: readonly string[],
): Promise<DiagnosticQuestion | null> {
  const conditions = [
    eq(questionKnowledgePoints.knowledgePointId, kpId),
    eq(questionKnowledgePoints.isPrimary, true),
    eq(questions.subjectId, subjectId),
    studentVisibleQuestionCondition(),
    inArray(questions.type, [...AUTO_GRADABLE_QUESTION_TYPES]),
  ];
  if (excludeQuestionIds.length > 0) {
    conditions.push(notInArray(questions.id, [...excludeQuestionIds]));
  }

  const [row] = await contentDb
    .select({
      id: questions.id,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
    })
    .from(questions)
    .innerJoin(
      questionKnowledgePoints,
      eq(questionKnowledgePoints.questionId, questions.id),
    )
    .where(and(...conditions))
    .orderBy(asc(questions.difficulty), asc(questions.id))
    .limit(1);

  return row ?? null;
}

async function pickTargetQuestion(
  session: SessionRow,
  excludeQuestionIds: readonly string[],
): Promise<{ question: DiagnosticQuestion; kpId: string } | null> {
  for (const kpId of asStringArray(session.targetKpIds)) {
    const question = await pickQuestionForKp(
      kpId,
      session.subjectId,
      excludeQuestionIds,
    );
    if (question) return { question, kpId };
  }
  return null;
}

async function pickHardPrerequisiteQuestion(
  itemKpId: string,
  session: SessionRow,
  excludeQuestionIds: readonly string[],
): Promise<{ question: DiagnosticQuestion; kpId: string } | null> {
  const edges = await contentDb
    .select({ prerequisiteId: prerequisiteEdges.prerequisiteId })
    .from(prerequisiteEdges)
    .where(
      and(
        eq(prerequisiteEdges.topicId, itemKpId),
        eq(prerequisiteEdges.strength, "hard"),
      ),
    )
    .orderBy(asc(prerequisiteEdges.prerequisiteId));

  const seen = new Set<string>();
  for (const edge of edges) {
    if (seen.has(edge.prerequisiteId)) continue;
    seen.add(edge.prerequisiteId);
    const question = await pickQuestionForKp(
      edge.prerequisiteId,
      session.subjectId,
      excludeQuestionIds,
    );
    if (question) return { question, kpId: edge.prerequisiteId };
  }
  return null;
}

async function insertSessionItem(
  tx: RuntimeTransaction,
  session: SessionRow,
  input: {
    sequence: number;
    question: DiagnosticQuestion;
    kpId: string;
    depth: number;
    reason: string;
  },
): Promise<SessionItemRow> {
  const [row] = await tx
    .insert(diagnosticSessionItems)
    .values({
      sessionId: session.id,
      questionId: input.question.id,
      knowledgePointId: input.kpId,
      sequence: input.sequence,
      prerequisiteDepth: input.depth,
      selectionReason: input.reason,
      state: "pending",
    })
    .returning();
  if (!row) throw new AppError("INTERNAL_ERROR", "创建诊断题目失败", 500);
  return row;
}

export async function getDiagnosticSessionView(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
): Promise<DiagnosticSessionView> {
  const [session] = await tx
    .select()
    .from(diagnosticSessions)
    .where(
      and(
        eq(diagnosticSessions.id, sessionId),
        eq(diagnosticSessions.orgId, ctx.orgId),
      ),
    )
    .limit(1);
  if (!session) throw new AppError("NOT_FOUND", "诊断会话不存在", 404);

  const itemRows = await tx
    .select({
      item: diagnosticSessionItems,
      kpName: knowledgePoints.name,
    })
    .from(diagnosticSessionItems)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, diagnosticSessionItems.knowledgePointId),
    )
    .where(eq(diagnosticSessionItems.sessionId, session.id))
    .orderBy(asc(diagnosticSessionItems.sequence));

  // 题目内容走内容服务读取：诊断题可能是 draft，运行时 RLS 只允许已发布题。
  const questionIds = [...new Set(itemRows.map((row) => row.item.questionId))];
  const questionRows =
    questionIds.length === 0
      ? []
      : await contentDb
          .select({
            id: questions.id,
            stem: questions.stem,
            type: questions.type,
            options: questions.options,
            difficulty: questions.difficulty,
            figureSvg: questions.figureSvg,
          })
          .from(questions)
          .where(inArray(questions.id, questionIds));
  const questionById = new Map(questionRows.map((row) => [row.id, row]));

  const items: DiagnosticSessionItemView[] = itemRows.map((row) => {
    const question = questionById.get(row.item.questionId);
    return {
      id: row.item.id,
      questionId: row.item.questionId,
      knowledgePointId: row.item.knowledgePointId,
      knowledgePointName: row.kpName,
      sequence: row.item.sequence,
      prerequisiteDepth: row.item.prerequisiteDepth,
      selectionReason: row.item.selectionReason,
      state: row.item.state,
      result: row.item.result,
      answeredAt: row.item.answeredAt,
      question: question ?? {
        id: row.item.questionId,
        stem: "题目内容暂不可用",
        type: "fill_blank",
        options: null,
        difficulty: 0,
        figureSvg: null,
      },
    };
  });

  const targets = asStringArray(session.targetKpIds);
  const targetRows = await getKnowledgePoints(targets);
  const targetNameById = new Map(targetRows.map((row) => [row.id, row.name]));

  return {
    session: {
      id: session.id,
      subjectId: session.subjectId,
      targetKpIds: targets,
      targetKpNames: targets.map((id) => targetNameById.get(id) ?? id),
      state: session.state,
      maxItems: session.maxItems,
      answeredCount: session.answeredCount,
      prerequisiteItems: session.prerequisiteItems,
      prerequisiteDepthReached: session.prerequisiteDepthReached,
      terminationReason: session.terminationReason,
      algorithmVersion: session.algorithmVersion,
      graphVersion: session.graphVersion,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
    },
    items,
    current: items.find((item) => item.state === "pending") ?? null,
    progress: {
      answered: session.answeredCount,
      max: session.maxItems,
      percent:
        session.maxItems === 0
          ? 0
          : Math.round((session.answeredCount / session.maxItems) * 100),
    },
  };
}

/** 创建会话；同一学生同一学科已有进行中会话时直接返回，保证可恢复。 */
export async function createDiagnosticSession(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { subjectId: string; targetKpIds: string[]; maxItems?: number },
): Promise<DiagnosticSessionView> {
  const normalized = normalizeSessionTargets(input.targetKpIds);
  if (normalized.error) {
    throw new AppError(
      "VALIDATION_ERROR",
      "一次诊断只支持 1—2 个目标知识点，请拆分会话",
      400,
    );
  }
  if (!isSubjectEnabled(input.subjectId)) {
    throw new AppError("FORBIDDEN", "该学科尚未开放", 403);
  }

  const kpRows = await getKnowledgePoints(normalized.ids);
  const kpById = new Map(kpRows.map((row) => [row.id, row]));
  for (const id of normalized.ids) {
    const kp = kpById.get(id);
    if (!kp) {
      throw new AppError("NOT_FOUND", "目标知识点不存在", 404);
    }
    if (kp.subjectId !== input.subjectId) {
      throw new AppError(
        "VALIDATION_ERROR",
        "目标知识点必须属于同一学科",
        400,
      );
    }
  }

  const [existing] = await tx
    .select({ id: diagnosticSessions.id })
    .from(diagnosticSessions)
    .where(
      and(
        eq(diagnosticSessions.orgId, ctx.orgId),
        eq(diagnosticSessions.userId, ctx.userId),
        eq(diagnosticSessions.subjectId, input.subjectId),
        eq(diagnosticSessions.state, "in_progress"),
      ),
    )
    .limit(1);
  if (existing) {
    return getDiagnosticSessionView(tx, ctx, existing.id);
  }

  const maxItems = Math.max(
    1,
    Math.min(SESSION_MAX_ITEMS, input.maxItems ?? SESSION_MAX_ITEMS),
  );
  const [session] = await tx
    .insert(diagnosticSessions)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      subjectId: input.subjectId,
      targetKpIds: normalized.ids,
      graphVersion: GRAPH_VERSION,
      algorithmVersion: SESSION_ALGORITHM_VERSION,
      state: "in_progress",
      maxItems,
    })
    .returning();
  if (!session) throw new AppError("INTERNAL_ERROR", "创建诊断会话失败", 500);

  const first = await pickTargetQuestion(session, []);
  if (!first) {
    await tx
      .update(diagnosticSessions)
      .set({
        state: "completed",
        terminationReason: "content_unavailable",
        endedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(diagnosticSessions.id, session.id));
    throw new AppError(
      "VALIDATION_ERROR",
      "目标知识点暂时没有可用的诊断题，请换一个知识点或先补题",
      400,
    );
  }

  await insertSessionItem(tx, session, {
    sequence: 1,
    question: first.question,
    kpId: first.kpId,
    depth: 0,
    reason: "target_evidence",
  });

  return getDiagnosticSessionView(tx, ctx, session.id);
}

export type SubmitSessionResponse = {
  view: DiagnosticSessionView;
  lastResult: { isCorrect: boolean; duplicate: boolean } | null;
  finished: boolean;
  terminationReason: string | null;
};

/** 提交一题，落作答证据并决定下一题或结束。 */
export async function submitDiagnosticSessionResponse(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
  input: {
    itemId: string;
    questionId: string;
    answer: string;
    clientAttemptId?: string;
    durationMs?: number;
  },
): Promise<SubmitSessionResponse> {
  const [session] = await tx
    .select()
    .from(diagnosticSessions)
    .where(
      and(
        eq(diagnosticSessions.id, sessionId),
        eq(diagnosticSessions.orgId, ctx.orgId),
        eq(diagnosticSessions.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!session) throw new AppError("NOT_FOUND", "诊断会话不存在", 404);
  if (session.state !== "in_progress") {
    return {
      view: await getDiagnosticSessionView(tx, ctx, session.id),
      lastResult: null,
      finished: true,
      terminationReason: session.terminationReason,
    };
  }

  const [item] = await tx
    .select()
    .from(diagnosticSessionItems)
    .where(
      and(
        eq(diagnosticSessionItems.id, input.itemId),
        eq(diagnosticSessionItems.sessionId, session.id),
        eq(diagnosticSessionItems.state, "pending"),
      ),
    )
    .limit(1);
  if (!item) {
    throw new AppError("NOT_FOUND", "诊断题目不存在或已作答", 404);
  }
  if (item.questionId !== input.questionId) {
    throw new AppError("VALIDATION_ERROR", "题目与会话不一致", 400);
  }

  const graded = await createGradedAttempt(tx, ctx, {
    questionId: item.questionId,
    answer: input.answer,
    clientAttemptId: input.clientAttemptId,
    durationMs: input.durationMs,
    context: "diagnostic",
  });

  const now = new Date().toISOString();
  await tx
    .update(diagnosticSessionItems)
    .set({
      state: "answered",
      attemptId: graded.attempt.id,
      result: graded.isCorrect ? "correct" : "incorrect",
      answeredAt: now,
    })
    .where(eq(diagnosticSessionItems.id, item.id));

  const answeredCount = session.answeredCount + 1;
  const prerequisiteItems =
    session.prerequisiteItems + (item.prerequisiteDepth > 0 ? 1 : 0);
  const depthReached = Math.max(
    session.prerequisiteDepthReached,
    item.prerequisiteDepth,
  );

  const items = await tx
    .select({
      knowledgePointId: diagnosticSessionItems.knowledgePointId,
      state: diagnosticSessionItems.state,
      result: diagnosticSessionItems.result,
      questionId: diagnosticSessionItems.questionId,
    })
    .from(diagnosticSessionItems)
    .where(eq(diagnosticSessionItems.sessionId, session.id));

  const answeredItems = items.filter((row) => row.state === "answered");
  const targetIds = asStringArray(session.targetKpIds);
  const allTargetsHaveEvidence = targetIds.every(
    (kpId) =>
      answeredItems.filter((row) => row.knowledgePointId === kpId).length >= 2,
  );

  const excludeQuestionIds = [
    ...new Set([
      ...items.map((row) => row.questionId),
      item.questionId,
    ]),
  ];

  const mayProbePrerequisite =
    !graded.isCorrect &&
    item.prerequisiteDepth < 2 &&
    prerequisiteItems < Math.floor(session.maxItems * 0.4);

  const prerequisite = mayProbePrerequisite
    ? await pickHardPrerequisiteQuestion(
        item.knowledgePointId,
        session,
        excludeQuestionIds,
      )
    : null;

  const decision = decideNextSessionAction({
    answeredCount,
    maxItems: session.maxItems,
    prerequisiteItems,
    lastAnswerCorrect: graded.isCorrect,
    lastDepth: item.prerequisiteDepth,
    hasHardPrerequisiteQuestion: prerequisite !== null,
    allTargetsHaveEvidence,
  });

  let terminationReason: SessionTerminationReason | null = null;
  if (decision.action === "finish") {
    terminationReason = decision.terminationReason ?? "no_more_questions";
  } else if (decision.action === "ask_prerequisite" && prerequisite) {
    await insertSessionItem(tx, session, {
      sequence: item.sequence + 1,
      question: prerequisite.question,
      kpId: prerequisite.kpId,
      depth: decision.nextDepth,
      reason: "hard_prerequisite",
    });
  } else {
    const next = await pickTargetQuestion(session, excludeQuestionIds);
    if (next) {
      await insertSessionItem(tx, session, {
        sequence: item.sequence + 1,
        question: next.question,
        kpId: next.kpId,
        depth: 0,
        reason: "target_evidence",
      });
    } else {
      terminationReason = "no_more_questions";
    }
  }

  await tx
    .update(diagnosticSessions)
    .set({
      answeredCount,
      prerequisiteItems,
      prerequisiteDepthReached: depthReached,
      ...(terminationReason
        ? {
            state: "completed" as const,
            terminationReason,
            endedAt: now,
          }
        : {}),
      updatedAt: now,
    })
    .where(eq(diagnosticSessions.id, session.id));

  return {
    view: await getDiagnosticSessionView(tx, ctx, session.id),
    lastResult: { isCorrect: graded.isCorrect, duplicate: graded.duplicate },
    finished: terminationReason !== null,
    terminationReason,
  };
}

export async function finishDiagnosticSession(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
): Promise<DiagnosticSessionView> {
  const [session] = await tx
    .select()
    .from(diagnosticSessions)
    .where(
      and(
        eq(diagnosticSessions.id, sessionId),
        eq(diagnosticSessions.orgId, ctx.orgId),
        eq(diagnosticSessions.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!session) throw new AppError("NOT_FOUND", "诊断会话不存在", 404);

  if (session.state === "in_progress") {
    const now = new Date().toISOString();
    await tx
      .update(diagnosticSessions)
      .set({
        state: "completed",
        terminationReason: "student_finished",
        endedAt: now,
        updatedAt: now,
      })
      .where(eq(diagnosticSessions.id, session.id));
  }

  return getDiagnosticSessionView(tx, ctx, session.id);
}

export type DiagnosticSessionReport = {
  session: DiagnosticSessionView["session"];
  stateLabel: string;
  targets: Array<{
    kpId: string;
    name: string;
    answered: number;
    correct: number;
    state: string;
    stateLabel: string;
  }>;
  rootCandidate: {
    kpId: string;
    name: string;
    depth: number;
    score: number | null;
    stateLabel: string;
  } | null;
  prerequisiteCandidates: Array<{
    kpId: string;
    name: string;
    depth: number;
    score: number | null;
  }>;
  evidence: Array<{
    itemId: string;
    questionId: string;
    questionStem: string;
    kpId: string;
    kpName: string;
    depth: number;
    result: string | null;
    answeredAt: string | null;
  }>;
  coverage: { depthReached: number; note: string };
};

/** 会话报告：目标知识点状态、前置候选、证据与覆盖范围。 */
export async function getDiagnosticSessionReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
): Promise<DiagnosticSessionReport> {
  const view = await getDiagnosticSessionView(tx, ctx, sessionId);
  const items = view.items;
  const answered = items.filter((item) => item.state === "answered");

  const targets = view.session.targetKpIds.map((kpId, index) => {
    const rows = answered.filter((item) => item.knowledgePointId === kpId);
    const correct = rows.filter((item) => item.result === "correct").length;
    const state = sessionMasteryState(correct, rows.length);
    return {
      kpId,
      name: view.session.targetKpNames[index] ?? kpId,
      answered: rows.length,
      correct,
      state,
      stateLabel: sessionStateLabel(state),
    };
  });

  const edges = await contentDb
    .select({
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
      strength: prerequisiteEdges.strength,
    })
    .from(prerequisiteEdges)
    .where(eq(prerequisiteEdges.strength, "hard"));

  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge.prerequisiteId);
    outgoing.set(edge.topicId, bucket);
  }

  const ancestorDepth = new Map<string, number>();
  const queue = view.session.targetKpIds.map((kpId) => ({ kpId, depth: 0 }));
  const visited = new Set(view.session.targetKpIds);
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= 2) continue;
    for (const prerequisiteId of outgoing.get(current.kpId) ?? []) {
      if (visited.has(prerequisiteId)) continue;
      visited.add(prerequisiteId);
      ancestorDepth.set(prerequisiteId, current.depth + 1);
      queue.push({ kpId: prerequisiteId, depth: current.depth + 1 });
    }
  }

  const ancestorIds = [...ancestorDepth.keys()];
  const ancestorKps = await getKnowledgePoints(ancestorIds);
  const ancestorNameById = new Map(
    ancestorKps.map((row) => [row.id, row.name]),
  );
  const masteryRows =
    ancestorIds.length === 0
      ? []
      : await tx
          .select({
            kpId: mastery.knowledgePointId,
            score: mastery.score,
          })
          .from(mastery)
          .where(
            and(
              eq(mastery.orgId, ctx.orgId),
              eq(mastery.userId, ctx.userId),
              inArray(mastery.knowledgePointId, ancestorIds),
            ),
          );
  const scoreByKp = new Map(
    masteryRows.map((row) => [
      row.kpId,
      row.score === null ? null : Number(row.score),
    ]),
  );

  const candidates = ancestorIds
    .map((kpId) => ({
      kpId,
      name: ancestorNameById.get(kpId) ?? kpId,
      depth: ancestorDepth.get(kpId) ?? 1,
      score: scoreByKp.get(kpId) ?? null,
    }))
    .sort((a, b) => {
      if (a.score === null && b.score === null) return a.depth - b.depth;
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return a.score - b.score;
    });

  const weakest = candidates.find(
    (candidate) => candidate.score !== null && candidate.score < 0.75,
  );

  return {
    session: view.session,
    stateLabel:
      view.session.state === "completed"
        ? "已完成"
        : view.session.state === "abandoned"
          ? "已放弃"
          : "进行中",
    targets,
    rootCandidate: weakest
      ? {
          ...weakest,
          stateLabel: masteryStateLabel(weakest.score),
        }
      : null,
    prerequisiteCandidates: candidates.slice(0, 5),
    evidence: items.map((item) => ({
      itemId: item.id,
      questionId: item.questionId,
      questionStem: item.question.stem.slice(0, 80),
      kpId: item.knowledgePointId,
      kpName: item.knowledgePointName,
      depth: item.prerequisiteDepth,
      result: item.result,
      answeredAt: item.answeredAt,
    })),
    coverage: {
      depthReached: view.session.prerequisiteDepthReached,
      note: sessionCoverageNote(view.session.prerequisiteDepthReached),
    },
  };
}
