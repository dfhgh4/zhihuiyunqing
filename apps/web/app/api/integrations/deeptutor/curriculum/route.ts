import { createHash } from "node:crypto";

import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";

import {
  curriculumStandards,
  contentDb,
  kpStandards,
  knowledgePoints,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  subjects,
} from "@k12/db";

import { verifyDeeptutorSyncRequest } from "@/lib/deeptutor-sync";
import { apiHandler, ok } from "@/lib/http";

const querySchema = z.object({
  orgId: z.string().uuid().optional(),
  version: z.string().trim().max(80).optional(),
});

function snapshotHash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 20);
}

/**
 * 课程/题库只读快照，供 DeepTutor 同步适配器拉取。
 * 只暴露已发布题目；机构题目按 orgId 过滤。
 */
export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    verifyDeeptutorSyncRequest(request);

    const url = new URL(request.url);
    const query = querySchema.parse({
      orgId: url.searchParams.get("orgId") ?? undefined,
      version: url.searchParams.get("version") ?? undefined,
    });
    const orgId = query.orgId ?? null;

    const [subjectRows, kpRows, edgeRows, standardRows, kpStandardRows, questionRows] =
      await Promise.all([
        contentDb.select().from(subjects).orderBy(asc(subjects.id)),
        contentDb.select().from(knowledgePoints).orderBy(asc(knowledgePoints.id)),
        contentDb
          .select({
            topicId: prerequisiteEdges.topicId,
            prerequisiteId: prerequisiteEdges.prerequisiteId,
            strength: prerequisiteEdges.strength,
            reason: prerequisiteEdges.reason,
          })
          .from(prerequisiteEdges)
          .orderBy(asc(prerequisiteEdges.topicId), asc(prerequisiteEdges.prerequisiteId)),
        contentDb
          .select({
            id: curriculumStandards.id,
            subjectId: curriculumStandards.subjectId,
            code: curriculumStandards.code,
            title: curriculumStandards.title,
            text: curriculumStandards.text,
            stage: curriculumStandards.stage,
          })
          .from(curriculumStandards)
          .orderBy(asc(curriculumStandards.id)),
        contentDb
          .select({
            knowledgePointId: kpStandards.knowledgePointId,
            standardId: kpStandards.standardId,
            confidence: kpStandards.confidence,
          })
          .from(kpStandards)
          .orderBy(asc(kpStandards.knowledgePointId), asc(kpStandards.standardId)),
        contentDb
          .select({
            id: questions.id,
            subjectId: questions.subjectId,
            type: questions.type,
            difficulty: questions.difficulty,
            stem: questions.stem,
            options: questions.options,
            answer: questions.answer,
            solution: questions.solution,
            figureSvg: questions.figureSvg,
            source: questions.source,
            sourceRef: questions.sourceRef,
            verified: questions.verified,
            updatedAt: questions.updatedAt,
          })
          .from(questions)
          .where(
            and(
              inArray(questions.status, ["draft", "published"]),
              orgId
                ? or(
                    isNull(questions.ownerOrgId),
                    and(eq(questions.visibility, "org"), eq(questions.ownerOrgId, orgId)),
                  )
                : isNull(questions.ownerOrgId),
            ),
          )
          .orderBy(asc(questions.id)),
      ]);

    const questionIds = questionRows.map((row) => row.id);
    const mappings =
      questionIds.length === 0
        ? []
        : await contentDb
            .select({
              questionId: questionKnowledgePoints.questionId,
              knowledgePointId: questionKnowledgePoints.knowledgePointId,
              weight: questionKnowledgePoints.weight,
              isPrimary: questionKnowledgePoints.isPrimary,
            })
            .from(questionKnowledgePoints)
            .where(inArray(questionKnowledgePoints.questionId, questionIds))
            .orderBy(
              asc(questionKnowledgePoints.questionId),
              asc(questionKnowledgePoints.knowledgePointId),
            );

    const payload = {
      orgId,
      subjects: subjectRows,
      knowledgePoints: kpRows.map((row) => ({
        id: row.id,
        subjectId: row.subjectId,
        name: row.name,
        domain: row.domain,
        grade: row.grade,
        semester: row.semester,
        chapter: row.chapter,
        type: row.type,
        description: row.description,
        masteryCriteria: row.masteryCriteria,
      })),
      prerequisiteEdges: edgeRows,
      standards: standardRows,
      kpStandards: kpStandardRows.map((row) => ({
        knowledgePointId: row.knowledgePointId,
        standardId: row.standardId,
        confidence: Number(row.confidence),
      })),
      questions: questionRows,
      questionKnowledgePoints: mappings.map((row) => ({
        questionId: row.questionId,
        knowledgePointId: row.knowledgePointId,
        weight: Number(row.weight),
        isPrimary: row.isPrimary,
      })),
    };

    const snapshotVersion = `v1-${snapshotHash(payload)}`;
    const counts = {
      subjects: payload.subjects.length,
      knowledgePoints: payload.knowledgePoints.length,
      prerequisiteEdges: payload.prerequisiteEdges.length,
      standards: payload.standards.length,
      questions: payload.questions.length,
    };

    if (query.version === snapshotVersion) {
      return ok(
        { notModified: true, snapshotVersion, generatedAt: new Date().toISOString(), counts },
        requestId,
      );
    }

    return new Response(
      JSON.stringify({
        notModified: false,
        snapshotVersion,
        generatedAt: new Date().toISOString(),
        counts,
        ...payload,
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
          "x-request-id": requestId,
          "x-snapshot-version": snapshotVersion,
        },
      },
    );
  });
}
