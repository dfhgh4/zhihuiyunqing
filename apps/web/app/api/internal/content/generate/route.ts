import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import { generateMicroLessonDraft } from "@/lib/micro-lesson-service";
import { assertQuestionReviewer } from "@/lib/question-review-service";
import type { TenantContext } from "@k12/db";

const bodySchema = z.object({
  title: z.string().trim().min(2).max(120),
  subjectId: z.string().trim().min(1).max(40),
  knowledgePointId: z.string().trim().min(1).max(80),
  sectionId: z.string().uuid().optional(),
  requirement: z.string().trim().max(1000).optional(),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };
    assertQuestionReviewer(ctx);
    const body = bodySchema.parse(await readJson(request));
    const result = await generateMicroLessonDraft(ctx, body);
    return ok(result, requestId, 201);
  });
}
