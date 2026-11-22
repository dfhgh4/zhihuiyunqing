import { and, desc, eq, ilike, sql } from "drizzle-orm";

import {
  auditLog,
  db,
  knowledgePoints,
  kpTextbookMappings,
  textbookEditions,
  textbookSections,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { assertQuestionReviewer } from "./question-review-service";

export type MappingView = {
  id: string;
  knowledgePointId: string;
  knowledgePointName: string;
  editionId: string;
  editionTitle: string;
  sectionId: string;
  sectionTitle: string;
  confidence: number;
  method: string;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  note: string | null;
};

export async function listTextbookMappings(filter: {
  subject?: string;
  verified?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: MappingView[]; total: number }> {
  const conditions = [];
  if (filter.subject) conditions.push(eq(textbookEditions.subject, filter.subject));
  if (filter.verified !== undefined) {
    conditions.push(eq(kpTextbookMappings.verified, filter.verified));
  }
  if (filter.q) conditions.push(ilike(knowledgePoints.name, `%${filter.q}%`));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const offset = Math.max(filter.offset ?? 0, 0);

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(kpTextbookMappings)
    .innerJoin(knowledgePoints, eq(knowledgePoints.id, kpTextbookMappings.knowledgePointId))
    .innerJoin(textbookEditions, eq(textbookEditions.id, kpTextbookMappings.textbookEditionId))
    .where(where);

  const rows = await db
    .select({
      id: kpTextbookMappings.id,
      knowledgePointId: kpTextbookMappings.knowledgePointId,
      knowledgePointName: knowledgePoints.name,
      editionId: kpTextbookMappings.textbookEditionId,
      editionTitle: textbookEditions.title,
      sectionId: kpTextbookMappings.sectionId,
      sectionTitle: textbookSections.title,
      confidence: kpTextbookMappings.confidence,
      method: kpTextbookMappings.method,
      verified: kpTextbookMappings.verified,
      verifiedBy: kpTextbookMappings.verifiedBy,
      verifiedAt: kpTextbookMappings.verifiedAt,
      note: kpTextbookMappings.note,
    })
    .from(kpTextbookMappings)
    .innerJoin(knowledgePoints, eq(knowledgePoints.id, kpTextbookMappings.knowledgePointId))
    .innerJoin(textbookEditions, eq(textbookEditions.id, kpTextbookMappings.textbookEditionId))
    .innerJoin(textbookSections, eq(textbookSections.id, kpTextbookMappings.sectionId))
    .where(where)
    .orderBy(desc(kpTextbookMappings.updatedAt))
    .limit(limit)
    .offset(offset);

  return {
    items: rows.map((row) => ({
      ...row,
      confidence: Number(row.confidence),
    })),
    total: Number(countRow?.total ?? 0),
  };
}

export async function reviewTextbookMapping(
  ctx: TenantContext,
  mappingId: string,
  action: "verify" | "unverify",
  note?: string,
): Promise<MappingView> {
  assertQuestionReviewer(ctx);
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(kpTextbookMappings)
      .where(eq(kpTextbookMappings.id, mappingId))
      .limit(1);
    if (!before) throw new AppError("NOT_FOUND", "映射不存在", 404);

    const now = new Date().toISOString();
    const [after] = await tx
      .update(kpTextbookMappings)
      .set(
        action === "verify"
          ? {
              verified: true,
              verifiedBy: ctx.userId,
              verifiedAt: now,
              updatedAt: now,
            }
          : {
              verified: false,
              verifiedBy: null,
              verifiedAt: null,
              updatedAt: now,
            },
      )
      .where(eq(kpTextbookMappings.id, mappingId))
      .returning();
    if (!after) throw new AppError("INTERNAL_ERROR", "映射审核失败", 500);

    await tx.insert(auditLog).values({
      orgId: ctx.orgId,
      actorId: ctx.userId,
      action: `textbook_mapping.${action}`,
      targetType: "kp_textbook_mapping",
      targetId: mappingId,
      before: { verified: before.verified, verifiedBy: before.verifiedBy },
      after: { verified: after.verified, verifiedBy: after.verifiedBy, note: note ?? null },
    });

    const [view] = await tx
      .select({
        id: kpTextbookMappings.id,
        knowledgePointId: kpTextbookMappings.knowledgePointId,
        knowledgePointName: knowledgePoints.name,
        editionId: kpTextbookMappings.textbookEditionId,
        editionTitle: textbookEditions.title,
        sectionId: kpTextbookMappings.sectionId,
        sectionTitle: textbookSections.title,
        confidence: kpTextbookMappings.confidence,
        method: kpTextbookMappings.method,
        verified: kpTextbookMappings.verified,
        verifiedBy: kpTextbookMappings.verifiedBy,
        verifiedAt: kpTextbookMappings.verifiedAt,
        note: kpTextbookMappings.note,
      })
      .from(kpTextbookMappings)
      .innerJoin(knowledgePoints, eq(knowledgePoints.id, kpTextbookMappings.knowledgePointId))
      .innerJoin(textbookEditions, eq(textbookEditions.id, kpTextbookMappings.textbookEditionId))
      .innerJoin(textbookSections, eq(textbookSections.id, kpTextbookMappings.sectionId))
      .where(eq(kpTextbookMappings.id, mappingId))
      .limit(1);

    return { ...view!, confidence: Number(view!.confidence) };
  });
}
