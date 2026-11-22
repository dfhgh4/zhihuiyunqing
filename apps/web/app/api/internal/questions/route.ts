import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";
import {
  assertQuestionReviewer,
  listQuestionsForReview,
  type QuestionReviewStatus,
} from "@/lib/question-review-service";
import type { TenantContext } from "@k12/db";

const querySchema = z.object({
  subject: z.string().trim().min(1).max(40).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  source: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

function toContext(session: Awaited<ReturnType<typeof requireSession>>, requestId: string): TenantContext {
  return {
    orgId: session.orgId,
    userId: session.userId,
    role: session.role,
    requestId,
  };
}

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx = toContext(session, requestId);
    assertQuestionReviewer(ctx);
    const url = new URL(request.url);
    const query = querySchema.parse({
      subject: url.searchParams.get("subject") ?? undefined,
      status: (url.searchParams.get("status") as QuestionReviewStatus | null) ?? undefined,
      source: url.searchParams.get("source") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    });
    const result = await listQuestionsForReview(query);
    return ok(result, requestId);
  });
}
