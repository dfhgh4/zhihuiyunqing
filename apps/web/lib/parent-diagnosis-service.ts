import { and, desc, eq, inArray } from "drizzle-orm";

import {
  attempts,
  contentDb,
  diagnoses,
  diagnosisAttempts,
  knowledgePoints,
  questions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

import { requireAuthorizedStudent } from "./guardian-service";

export type DiagnosisEvidenceItem = {
  attemptId: string;
  questionId: string;
  questionStem: string;
  result: string;
  hintLevel: number;
  occurredAt: string;
};

export type StudentDiagnosisView = {
  id: string;
  status: string;
  statusLabel: string;
  evidenceLevel: string;
  summary: string | null;
  createdAt: string;
  target: { id: string; name: string } | null;
  root: { id: string; name: string } | null;
  probeKps: Array<{ id: string; name: string }>;
  evidence: DiagnosisEvidenceItem[];
  coverage: { depthReached: number; note: string };
};

export type StudentDiagnosisReport = {
  diagnosis: StudentDiagnosisView | null;
  message: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  pending: "待评估",
  ready: "已定位根因",
  review: "需要人工复核",
  insufficient_evidence: "证据不足，建议补测",
  no_issue: "本题未发现缺口",
  failed: "诊断失败",
};

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function depthReached(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const candidates = (value as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return 0;
  return candidates.reduce((max, candidate) => {
    const depth =
      candidate && typeof candidate === "object"
        ? Number((candidate as { depth?: unknown }).depth)
        : 0;
    return Number.isFinite(depth) ? Math.max(max, depth) : max;
  }, 0);
}

/** 家长端诊断报告：只展示证据摘要与结论，不返回完整对话正文。 */
export async function getStudentDiagnosisReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<StudentDiagnosisReport> {
  await requireAuthorizedStudent(tx, ctx, studentUserId);

  const [diagnosis] = await tx
    .select()
    .from(diagnoses)
    .where(
      and(eq(diagnoses.orgId, ctx.orgId), eq(diagnoses.userId, studentUserId)),
    )
    .orderBy(desc(diagnoses.createdAt))
    .limit(1);

  if (!diagnosis) {
    return { diagnosis: null, message: "该学生还没有诊断记录。" };
  }

  const probeIds = asStringArray(diagnosis.recommendedProbeKpIds);
  const kpIds = [
    ...new Set(
      [diagnosis.targetKpId, diagnosis.rootKpId, ...probeIds].filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
  const kpRows =
    kpIds.length === 0
      ? []
      : await contentDb
          .select({ id: knowledgePoints.id, name: knowledgePoints.name })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kpIds));
  const kpById = new Map(kpRows.map((row) => [row.id, row.name]));

  const evidenceRows = await tx
    .select({
      attemptId: diagnosisAttempts.attemptId,
      evidenceRole: diagnosisAttempts.evidenceRole,
      questionId: attempts.questionId,
      isCorrect: attempts.isCorrect,
      hintsUsed: attempts.hintsUsed,
      createdAt: attempts.createdAt,
    })
    .from(diagnosisAttempts)
    .innerJoin(attempts, eq(attempts.id, diagnosisAttempts.attemptId))
    .where(eq(diagnosisAttempts.diagnosisId, diagnosis.id))
    .orderBy(desc(attempts.createdAt))
    .limit(10);

  const questionIds = [...new Set(evidenceRows.map((row) => row.questionId))];
  const questionRows =
    questionIds.length === 0
      ? []
      : await contentDb
          .select({ id: questions.id, stem: questions.stem })
          .from(questions)
          .where(inArray(questions.id, questionIds));
  const stemById = new Map(questionRows.map((row) => [row.id, row.stem]));

  const depth = depthReached(diagnosis.evidence);
  const coverageNote =
    depth > 2
      ? `本次诊断回溯到第 ${depth} 层，超过产品约定的 2 层展示上限；更深层未逐层展示。`
      : depth === 2
        ? "本次诊断覆盖到第 2 层前置知识点，更深层未测。"
        : depth === 1
          ? "本次诊断覆盖到第 1 层前置知识点，更深层未测。"
          : "本次诊断未回溯到前置知识点，覆盖范围有限。";

  return {
    diagnosis: {
      id: diagnosis.id,
      status: diagnosis.status,
      statusLabel: STATUS_LABEL[diagnosis.status] ?? diagnosis.status,
      evidenceLevel: diagnosis.evidenceLevel,
      summary: diagnosis.summary,
      createdAt: diagnosis.createdAt,
      target: diagnosis.targetKpId
        ? {
            id: diagnosis.targetKpId,
            name: kpById.get(diagnosis.targetKpId) ?? diagnosis.targetKpId,
          }
        : null,
      root: diagnosis.rootKpId
        ? {
            id: diagnosis.rootKpId,
            name: kpById.get(diagnosis.rootKpId) ?? diagnosis.rootKpId,
          }
        : null,
      probeKps: probeIds.map((id) => ({ id, name: kpById.get(id) ?? id })),
      evidence: evidenceRows.map((row) => ({
        attemptId: row.attemptId,
        questionId: row.questionId,
        questionStem: (stemById.get(row.questionId) ?? "题目内容不可用").slice(0, 80),
        result:
          row.isCorrect === true
            ? "正确"
            : row.isCorrect === false
              ? "错误"
              : "未判定",
        hintLevel: row.hintsUsed,
        occurredAt: row.createdAt,
      })),
      coverage: { depthReached: depth, note: coverageNote },
    },
    message: null,
  };
}
