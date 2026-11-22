import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { contentDb, knowledgePoints } from "@k12/db";

import { apiHandler, ok } from "@/lib/http";
import { requireSession } from "@/lib/auth";

const querySchema = z.object({
  ids: z.string().optional(),
  subject: z.string().trim().min(1).max(40).default("math"),
  source: z.string().trim().min(1).max(40).optional(),
  grade: z.coerce.number().int().min(1).max(14).optional(),
  semester: z.enum(["上", "下", "全"]).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    await requireSession();
    const url = new URL(request.url);
    const query = querySchema.parse({
      ids: url.searchParams.get("ids") ?? undefined,
      subject: url.searchParams.get("subject") ?? "math",
      source: url.searchParams.get("source") ?? undefined,
      grade: url.searchParams.get("grade") ?? undefined,
      semester: url.searchParams.get("semester") ?? undefined,
    });

    const ids = query.ids
      ? query.ids.split(",").map((item) => item.trim()).filter(Boolean)
      : [];

    const conditions = [];
    if (ids.length > 0) {
      conditions.push(inArray(knowledgePoints.id, ids));
    } else {
      conditions.push(eq(knowledgePoints.subjectId, query.subject));
      if (query.source) {
        conditions.push(eq(knowledgePoints.source, query.source));
      }
      if (query.grade !== undefined) {
        conditions.push(eq(knowledgePoints.grade, query.grade));
      }
      if (query.semester) {
        conditions.push(eq(knowledgePoints.semester, query.semester));
      }
    }

    const rows = await contentDb
      .select({
        id: knowledgePoints.id,
        name: knowledgePoints.name,
        subjectId: knowledgePoints.subjectId,
        source: knowledgePoints.source,
        grade: knowledgePoints.grade,
        semester: knowledgePoints.semester,
        chapter: knowledgePoints.chapter,
        domain: knowledgePoints.domain,
      })
      .from(knowledgePoints)
      .where(and(...conditions))
      .orderBy(
        asc(knowledgePoints.grade),
        asc(knowledgePoints.semester),
        asc(knowledgePoints.chapter),
        asc(knowledgePoints.name),
      )
      .limit(300);

    return ok({ knowledgePoints: rows }, requestId);
  });
}
