import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";

import {
  attemptAnnotations,
  attempts,
  contentDb,
  diagnosisAttempts,
  diagnoses,
  knowledgePoints,
  mastery,
  misconceptions,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  assessDiagnosis,
  findRootCauseCandidates,
  matchMisconceptions,
  type DiagnosisAssessment,
  type DiagnosisExplainFacts,
  type EvidenceItem,
  type MasteryRow,
  type MisconceptionMatch,
  type PrerequisiteEdge,
  type RootCauseCandidate,
} from "@k12/domain";

import { createGradedAttempt } from "./attempt-service";
import { attachQuestionAssets } from "./question-assets";
import { studentVisibleQuestionCondition } from "./question-visibility";

export const GRAPH_VERSION =
  process.env.GRAPH_VERSION ?? "taxonomy@402572c+question-bank-rule@v1.0";

export type DiagnosisRow = typeof diagnoses.$inferSelect;

function toMasteryRow(row: {
  knowledgePointId: string;
  score: string | null;
  evidenceState: string;
  attempts: number;
  correct: number;
}): MasteryRow {
  return {
    kpId: row.knowledgePointId,
    score: row.score === null ? null : Number(row.score),
    evidenceState: row.evidenceState as MasteryRow["evidenceState"],
    attempts: row.attempts,
    correct: row.correct,
  };
}

export async function getPrimaryKnowledgePoint(questionId: string): Promise<string | null> {
  const [row] = await contentDb
    .select({ kpId: questionKnowledgePoints.knowledgePointId })
    .from(questionKnowledgePoints)
    .where(
      and(
        eq(questionKnowledgePoints.questionId, questionId),
        eq(questionKnowledgePoints.isPrimary, true),
      ),
    )
    .limit(1);
  return row?.kpId ?? null;
}

export async function getAllEdges(): Promise<PrerequisiteEdge[]> {
  const rows = await contentDb
    .select({
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
      strength: prerequisiteEdges.strength,
    })
    .from(prerequisiteEdges);
  return rows.map((row) => ({
    topicId: row.topicId,
    prerequisiteId: row.prerequisiteId,
    strength: row.strength === "hard" ? "hard" : "soft",
  }));
}

export function collectAncestorIds(
  targetKpId: string,
  edges: readonly PrerequisiteEdge[],
  maxDepth = 5,
): string[] {
  const outgoing = new Map<string, PrerequisiteEdge[]>();
  for (const edge of edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge);
    outgoing.set(edge.topicId, bucket);
  }
  const visited = new Set<string>([targetKpId]);
  const result: string[] = [];
  const queue: Array<{ kpId: string; depth: number }> = [{ kpId: targetKpId, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;
    for (const edge of outgoing.get(current.kpId) ?? []) {
      if (visited.has(edge.prerequisiteId)) continue;
      visited.add(edge.prerequisiteId);
      result.push(edge.prerequisiteId);
      queue.push({ kpId: edge.prerequisiteId, depth: current.depth + 1 });
    }
  }
  return result;
}

async function getMasteryRows(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  kpIds: readonly string[],
): Promise<MasteryRow[]> {
  if (kpIds.length === 0) return [];
  const rows = await tx
    .select({
      knowledgePointId: mastery.knowledgePointId,
      score: mastery.score,
      evidenceState: mastery.evidenceState,
      attempts: mastery.attempts,
      correct: mastery.correct,
    })
    .from(mastery)
    .where(
      and(
        eq(mastery.orgId, ctx.orgId),
        eq(mastery.userId, ctx.userId),
        inArray(mastery.knowledgePointId, [...kpIds]),
      ),
    );
  return rows.map(toMasteryRow);
}

async function getEvidence(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  kpIds: readonly string[],
  diagnosisId?: string,
): Promise<EvidenceItem[]> {
  if (kpIds.length === 0) return [];

  const mappings = await contentDb
    .select({
      questionId: questionKnowledgePoints.questionId,
      kpId: questionKnowledgePoints.knowledgePointId,
    })
    .from(questionKnowledgePoints)
    .where(
      and(
        inArray(questionKnowledgePoints.knowledgePointId, [...kpIds]),
        eq(questionKnowledgePoints.isPrimary, true),
      ),
    );
  const kpByQuestion = new Map(mappings.map((row) => [row.questionId, row.kpId]));
  const questionIds = [...kpByQuestion.keys()];
  if (questionIds.length === 0) return [];

  const attemptRows = await tx
    .select({
      id: attempts.id,
      questionId: attempts.questionId,
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, ctx.userId),
        inArray(attempts.questionId, questionIds),
        isNotNull(attempts.gradedAt),
        isNotNull(attempts.isCorrect),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(200);

  const roleByAttempt = new Map<string, EvidenceItem["role"]>();
  if (diagnosisId) {
    const links = await tx
      .select({
        attemptId: diagnosisAttempts.attemptId,
        role: diagnosisAttempts.evidenceRole,
      })
      .from(diagnosisAttempts)
      .where(eq(diagnosisAttempts.diagnosisId, diagnosisId));
    for (const link of links) {
      roleByAttempt.set(
        link.attemptId,
        link.role as EvidenceItem["role"],
      );
    }
  }

  const result: EvidenceItem[] = [];
  for (const row of attemptRows) {
    const kpId = kpByQuestion.get(row.questionId);
    if (!kpId) continue;
    result.push({
      attemptId: row.id,
      kpId,
      correct: row.isCorrect === true,
      role: roleByAttempt.get(row.id) ?? "historical",
      occurredAt: new Date(row.createdAt),
    });
  }
  return result;
}

async function insertEvidenceLinks(
  tx: RuntimeTransaction,
  diagnosisId: string,
  evidence: readonly EvidenceItem[],
): Promise<void> {
  for (const item of evidence.slice(0, 60)) {
    await tx
      .insert(diagnosisAttempts)
      .values({
        diagnosisId,
        attemptId: item.attemptId,
        knowledgePointId: item.kpId,
        evidenceRole: item.role,
      })
      .onConflictDoNothing();
  }
}

async function buildAssessment(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  targetKpId: string,
  currentAttemptId: string | null,
  diagnosisId?: string,
): Promise<{
  candidates: RootCauseCandidate[];
  assessment: DiagnosisAssessment;
  evidence: EvidenceItem[];
}> {
  const edges = await getAllEdges();
  const ancestorIds = collectAncestorIds(targetKpId, edges);
  const masteryRows = await getMasteryRows(tx, ctx, ancestorIds);
  const historical = await getEvidence(tx, ctx, [targetKpId, ...ancestorIds], diagnosisId);
  const evidence = [...historical];
  if (currentAttemptId) {
    const [current] = await tx
      .select({
        id: attempts.id,
        questionId: attempts.questionId,
        isCorrect: attempts.isCorrect,
        createdAt: attempts.createdAt,
      })
      .from(attempts)
      .where(eq(attempts.id, currentAttemptId))
      .limit(1);
    if (current && current.isCorrect !== null) {
      evidence.push({
        attemptId: current.id,
        kpId: targetKpId,
        correct: current.isCorrect,
        role: "current",
        occurredAt: new Date(current.createdAt),
      });
    }
  }

  const candidates = findRootCauseCandidates({
    targetKpId,
    edges,
    mastery: masteryRows,
    evidence,
  });
  const assessment = assessDiagnosis({
    targetKpId,
    currentCorrect: evidence.some((item) => item.role === "current" && item.correct),
    candidates,
    evidence,
  });
  return { candidates, assessment, evidence };
}

async function findDiagnosisByCurrentAttempt(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  attemptId: string,
): Promise<DiagnosisRow | null> {
  const [row] = await tx
    .select({ diagnosis: diagnoses })
    .from(diagnoses)
    .innerJoin(diagnosisAttempts, eq(diagnosisAttempts.diagnosisId, diagnoses.id))
    .where(
      and(
        eq(diagnoses.orgId, ctx.orgId),
        eq(diagnoses.userId, ctx.userId),
        eq(diagnosisAttempts.attemptId, attemptId),
        eq(diagnosisAttempts.evidenceRole, "current"),
      ),
    )
    .orderBy(desc(diagnoses.createdAt))
    .limit(1);
  return row?.diagnosis ?? null;
}

/**
 * 按客户端幂等键查找已生成的诊断。
 * 用于在扣减配额前识别重试请求，避免同一 clientAttemptId 重复消耗诊断额度。
 */
export async function findDiagnosisByClientAttemptId(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  clientAttemptId: string,
): Promise<DiagnosisRow | null> {
  const [row] = await tx
    .select({ diagnosis: diagnoses })
    .from(attempts)
    .innerJoin(diagnosisAttempts, eq(diagnosisAttempts.attemptId, attempts.id))
    .innerJoin(diagnoses, eq(diagnoses.id, diagnosisAttempts.diagnosisId))
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, ctx.userId),
        eq(attempts.clientAttemptId, clientAttemptId),
        eq(diagnosisAttempts.evidenceRole, "current"),
      ),
    )
    .orderBy(desc(diagnoses.createdAt))
    .limit(1);
  return row?.diagnosis ?? null;
}

export async function createDiagnosis(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    questionId: string;
    answer: string;
    clientAttemptId?: string;
    durationMs?: number;
  },
): Promise<DiagnosisRow> {
  const primaryKpId = await getPrimaryKnowledgePoint(input.questionId);
  const graded = await createGradedAttempt(tx, ctx, {
    questionId: input.questionId,
    answer: input.answer,
    clientAttemptId: input.clientAttemptId,
    durationMs: input.durationMs,
    context: "diagnostic",
  });

  if (graded.duplicate) {
    const existing = await findDiagnosisByCurrentAttempt(tx, ctx, graded.attempt.id);
    if (existing) return existing;
  }

  if (!primaryKpId) {
    const [row] = await tx
      .insert(diagnoses)
      .values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        targetKpId: null,
        rootKpId: null,
        confidence: null,
        evidenceLevel: "none",
        graphVersion: GRAPH_VERSION,
        recommendedProbeKpIds: [],
        summary: "题目知识点需要人工确认后再诊断。",
        evidence: { reason: "missing_primary_kp" },
        status: "review",
      })
      .returning();
    return row!;
  }

  if (graded.isCorrect) {
    const [row] = await tx
      .insert(diagnoses)
      .values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        targetKpId: primaryKpId,
        rootKpId: null,
        confidence: null,
        evidenceLevel: "low",
        graphVersion: GRAPH_VERSION,
        recommendedProbeKpIds: [],
        summary: "本题作答正确，无需生成错因诊断。",
        evidence: { reason: "current_correct" },
        status: "no_issue",
      })
      .returning();
    if (row) {
      await insertEvidenceLinks(tx, row.id, [
        {
          attemptId: graded.attempt.id,
          kpId: primaryKpId,
          correct: true,
          role: "current",
          occurredAt: new Date(),
        },
      ]);
    }
    return row!;
  }

  const { candidates, assessment, evidence } = await buildAssessment(
    tx,
    ctx,
    primaryKpId,
    graded.attempt.id,
  );

  const [row] = await tx
    .insert(diagnoses)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      targetKpId: primaryKpId,
      rootKpId: assessment.rootKpId,
      rankingScore:
        assessment.rankingScore === null ? null : String(assessment.rankingScore),
      confidence: null,
      evidenceLevel: assessment.level,
      graphVersion: GRAPH_VERSION,
      recommendedProbeKpIds: assessment.probeKpIds,
      summary: assessment.reason,
      evidence: {
        reason: assessment.reason,
        candidates: candidates.slice(0, 10),
      },
      status: assessment.status,
    })
    .returning();

  if (!row) throw new AppError("INTERNAL_ERROR", "创建诊断失败", 500);
  await insertEvidenceLinks(tx, row.id, evidence);
  return row;
}

export async function evaluateDiagnosis(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  diagnosisId: string,
): Promise<DiagnosisRow> {
  const [row] = await tx
    .select()
    .from(diagnoses)
    .where(
      and(
        eq(diagnoses.id, diagnosisId),
        eq(diagnoses.orgId, ctx.orgId),
        eq(diagnoses.userId, ctx.userId),
      ),
    )
    .limit(1);

  if (!row) throw new AppError("NOT_FOUND", "诊断不存在", 404);
  if (!row.targetKpId) return row;

  const current = await tx
    .select({ id: attempts.id })
    .from(diagnoses)
    .innerJoin(diagnosisAttempts, eq(diagnosisAttempts.diagnosisId, diagnoses.id))
    .innerJoin(attempts, eq(attempts.id, diagnosisAttempts.attemptId))
    .where(
      and(
        eq(diagnoses.id, diagnosisId),
        eq(diagnosisAttempts.evidenceRole, "current"),
      ),
    )
    .limit(1);

  const { candidates, assessment } = await buildAssessment(
    tx,
    ctx,
    row.targetKpId,
    current[0]?.id ?? null,
    diagnosisId,
  );

  const [updated] = await tx
    .update(diagnoses)
    .set({
      rootKpId: assessment.rootKpId,
      rankingScore:
        assessment.rankingScore === null ? null : String(assessment.rankingScore),
      confidence: null,
      evidenceLevel: assessment.level,
      recommendedProbeKpIds: assessment.probeKpIds,
      summary: assessment.reason,
      evidence: {
        reason: assessment.reason,
        candidates: candidates.slice(0, 10),
      },
      status: assessment.status,
    })
    .where(eq(diagnoses.id, diagnosisId))
    .returning();

  return updated ?? row;
}

export async function getDiagnosis(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  diagnosisId: string,
): Promise<DiagnosisRow> {
  const [row] = await tx
    .select()
    .from(diagnoses)
    .where(
      and(
        eq(diagnoses.id, diagnosisId),
        eq(diagnoses.orgId, ctx.orgId),
        eq(diagnoses.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!row) throw new AppError("NOT_FOUND", "诊断不存在", 404);
  return row;
}

export async function getProbeQuestions(
  diagnosisId: string,
  kpIds: readonly string[],
): Promise<
  Array<{
    id: string;
    stem: string;
    type: string;
    options: unknown;
    difficulty: number;
    figureSvg: string | null;
    kpId: string;
    kpName: string;
    assets: Array<{ id: string; role: string; url: string | null }>;
  }>
> {
  const result: Array<{
    id: string;
    stem: string;
    type: string;
    options: unknown;
    difficulty: number;
    figureSvg: string | null;
    kpId: string;
    kpName: string;
  }> = [];

  for (const kpId of kpIds) {
    const [kp] = await contentDb
      .select({
        name: knowledgePoints.name,
        subjectId: knowledgePoints.subjectId,
      })
      .from(knowledgePoints)
      .where(eq(knowledgePoints.id, kpId))
      .limit(1);
    if (!kp) continue;

    const sources =
      kp.subjectId === "math"
        ? ["taxonomy"]
        : ["imported", "livebook", "taxonomy"];
    const rows = await contentDb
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
      .where(
        and(
          eq(questionKnowledgePoints.knowledgePointId, kpId),
          eq(questionKnowledgePoints.isPrimary, true),
          eq(questions.subjectId, kp.subjectId),
          inArray(questions.source, sources),
          studentVisibleQuestionCondition(),
          inArray(questions.type, [
            "fill_blank",
            "single_choice",
            "multi_choice",
            "calculation",
          ]),
        ),
      )
      .orderBy(questions.difficulty)
      .limit(2);

    for (const row of rows) {
      result.push({ ...row, kpId, kpName: kp.name });
      if (result.length >= 5) {
        return attachQuestionAssets(result);
      }
    }
  }
  return attachQuestionAssets(result);
}

export function serializeDiagnosis(row: DiagnosisRow): Record<string, unknown> {
  return {
    id: row.id,
    status: row.status,
    targetKpId: row.targetKpId,
    rootKpId: row.rootKpId,
    rankingScore: row.rankingScore === null ? null : Number(row.rankingScore),
    confidence: row.confidence === null ? null : Number(row.confidence),
    evidenceLevel: row.evidenceLevel,
    calibrationVersion: row.calibrationVersion,
    graphVersion: row.graphVersion,
    summary: row.summary,
    recommendedProbeKpIds: row.recommendedProbeKpIds,
    evidence: row.evidence,
    createdAt: row.createdAt,
  };
}

export type DiagnosisDetail = {
  diagnosis: DiagnosisRow;
  targetKpName: string | null;
  rootKpName: string | null;
  evidenceLinks: Array<{
    attemptId: string;
    kpId: string;
    kpName: string | null;
    correct: boolean | null;
    role: string;
    occurredAt: string | null;
    annotations: Array<{ id: string; body: string; visibility: string }>;
  }>;
  candidates: Array<{
    kpId: string;
    kpName: string | null;
    depth: number;
    gap: number | null;
    rankingScore: number | null;
    directEvidenceCount: number;
    needsProbe: boolean;
    reason: string;
  }>;
  misconceptions: MisconceptionMatch[];
};

/**
 * 把诊断详情收敛成 AI 解释所需的脱敏事实：只有知识点名称、候选顺序、
 * 证据计数与等级；不含用户 id、姓名、作答原文。
 */
export function buildExplainFacts(detail: DiagnosisDetail): DiagnosisExplainFacts {
  const evidence = detail.evidenceLinks;
  const correct = evidence.filter((item) => item.correct === true).length;
  const incorrect = evidence.filter((item) => item.correct === false).length;
  const current = evidence.find((item) => item.role === "current");
  return {
    status: detail.diagnosis.status,
    evidenceLevel: detail.diagnosis.evidenceLevel,
    targetKpName: detail.targetKpName,
    rootKpName: detail.rootKpName,
    currentCorrect: current?.correct ?? null,
    candidates: detail.candidates.map((candidate) => ({
      kpName: candidate.kpName,
      depth: candidate.depth,
      rankingScore: candidate.rankingScore,
      needsProbe: candidate.needsProbe,
      reason: candidate.reason,
    })),
    evidence: {
      total: evidence.length,
      correct,
      incorrect,
    },
  };
}

export async function getDiagnosisDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  diagnosisId: string,
): Promise<DiagnosisDetail> {
  const diagnosis = await getDiagnosis(tx, ctx, diagnosisId);

  const links = await tx
    .select({
      attemptId: diagnosisAttempts.attemptId,
      kpId: diagnosisAttempts.knowledgePointId,
      role: diagnosisAttempts.evidenceRole,
    })
    .from(diagnosisAttempts)
    .where(eq(diagnosisAttempts.diagnosisId, diagnosisId));

  const attemptIds = [...new Set(links.map((link) => link.attemptId))];
  const attemptRows =
    attemptIds.length > 0
      ? await tx
          .select({
            id: attempts.id,
            isCorrect: attempts.isCorrect,
            answer: attempts.answer,
            createdAt: attempts.createdAt,
          })
          .from(attempts)
          .where(inArray(attempts.id, attemptIds))
      : [];
  const attemptById = new Map(attemptRows.map((row) => [row.id, row]));

  const annotationRows =
    attemptIds.length > 0
      ? await tx
          .select({
            id: attemptAnnotations.id,
            attemptId: attemptAnnotations.attemptId,
            body: attemptAnnotations.body,
            visibility: attemptAnnotations.visibility,
          })
          .from(attemptAnnotations)
          .where(
            and(
              eq(attemptAnnotations.orgId, ctx.orgId),
              inArray(attemptAnnotations.attemptId, attemptIds),
              isNull(attemptAnnotations.deletedAt),
            ),
          )
          .orderBy(asc(attemptAnnotations.createdAt))
      : [];

  const annotationsByAttempt = new Map<
    string,
    Array<{ id: string; body: string; visibility: string }>
  >();
  for (const row of annotationRows) {
    const bucket = annotationsByAttempt.get(row.attemptId) ?? [];
    bucket.push({ id: row.id, body: row.body, visibility: row.visibility });
    annotationsByAttempt.set(row.attemptId, bucket);
  }

  const evidence = diagnosis.evidence as {
    candidates?: Array<{
      kpId: string;
      depth: number;
      gap: number | null;
      rankingScore: number | null;
      directEvidenceCount: number;
      needsProbe: boolean;
      reason: string;
    }>;
  } | null;

  const candidateRows = Array.isArray(evidence?.candidates) ? evidence.candidates : [];
  const kpIds = [
    ...new Set([
      ...links.map((link) => link.kpId),
      ...candidateRows.map((row) => row.kpId),
      ...(diagnosis.targetKpId ? [diagnosis.targetKpId] : []),
      ...(diagnosis.rootKpId ? [diagnosis.rootKpId] : []),
    ]),
  ];
  const kpRows =
    kpIds.length > 0
      ? await contentDb
          .select({ id: knowledgePoints.id, name: knowledgePoints.name })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kpIds))
      : [];
  const kpNameById = new Map(kpRows.map((row) => [row.id, row.name]));

  const roleOrder: Record<string, number> = {
    current: 0,
    probe: 1,
    contradiction: 2,
    historical: 3,
  };

  const evidenceLinks = links
    .map((link) => {
      const attempt = attemptById.get(link.attemptId);
      return {
        attemptId: link.attemptId,
        kpId: link.kpId,
        kpName: kpNameById.get(link.kpId) ?? null,
        correct: attempt?.isCorrect ?? null,
        role: link.role,
        occurredAt: attempt?.createdAt ?? null,
        annotations: annotationsByAttempt.get(link.attemptId) ?? [],
      };
    })
    .sort((a, b) => {
      const roleDiff = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
      if (roleDiff !== 0) return roleDiff;
      return String(b.occurredAt ?? "").localeCompare(String(a.occurredAt ?? ""));
    });

  const candidates = candidateRows.slice(0, 8).map((row) => ({
    ...row,
    kpName: kpNameById.get(row.kpId) ?? null,
  }));

  const wrongAttempts = links.flatMap((link) => {
    const attempt = attemptById.get(link.attemptId);
    if (!attempt || attempt.isCorrect !== false) return [];
    return [{ kpId: link.kpId, answer: attempt.answer }];
  });

  const misconceptionRows =
    kpIds.length > 0
      ? await contentDb
          .select({
            id: misconceptions.id,
            knowledgePointId: misconceptions.knowledgePointId,
            label: misconceptions.label,
            description: misconceptions.description,
            remediation: misconceptions.remediation,
            source: misconceptions.source,
            evidenceRules: misconceptions.evidenceRules,
          })
          .from(misconceptions)
          .where(
            and(
              inArray(misconceptions.knowledgePointId, kpIds),
              eq(misconceptions.verified, true),
              or(isNull(misconceptions.orgId), eq(misconceptions.orgId, ctx.orgId)),
            ),
          )
      : [];

  const misconceptionMatches = matchMisconceptions({
    misconceptions: misconceptionRows,
    wrongAttempts,
  });

  return {
    diagnosis,
    targetKpName: diagnosis.targetKpId
      ? (kpNameById.get(diagnosis.targetKpId) ?? null)
      : null,
    rootKpName: diagnosis.rootKpId
      ? (kpNameById.get(diagnosis.rootKpId) ?? null)
      : null,
    evidenceLinks,
    candidates,
    misconceptions: misconceptionMatches,
  };
}

