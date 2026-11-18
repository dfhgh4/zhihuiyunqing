import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { contentDb, knowledgePoints } from "@k12/db";

import { apiHandler, ok } from "@/lib/http";
import { requireSession } from "@/lib/auth";

const querySchema = z.object({
  ids: z.string().optional(),
  grade: z.coerce.number().int().min(1).max(14).default(7),
  semester: z.string().max(4).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    await requireSession();
    const url = new URL(request.url);
    const query = querySchema.parse({
      ids: url.searchParams.get("ids") ?? undefined,
      grade: url.searchParams.get("grade") ?? 7,
      semester: url.searchParams.get("semester") ?? "上",
    });

    const ids = query.ids
      ? query.ids.split(",").map((item) => item.trim()).filter(Boolean)
      : [];

    const conditions = [];
    if (ids.length > 0) {
      conditions.push(inArray(knowledgePoints.id, ids));
    } else {
      conditions.push(
        eq(knowledgePoints.subjectId, "math"),
        eq(knowledgePoints.grade, query.grade),
      );
      if (query.semester) {
        conditions.push(eq(knowledgePoints.semester, query.semester));
      }
    }

    const rows = await contentDb
      .select({
        id: knowledgePoints.id,
        name: knowledgePoints.name,
        chapter: knowledgePoints.chapter,
        domain: knowledgePoints.domain,
      })
      .from(knowledgePoints)
      .where(and(...conditions))
      .orderBy(asc(knowledgePoints.id))
      .limit(300);

    return ok({ knowledgePoints: rows }, requestId);
  });
}
