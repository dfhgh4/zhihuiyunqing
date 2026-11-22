import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import {
  assertQuestionReviewer,
  bulkReviewQuestions,
} from "@/lib/question-review-service";
import type { TenantContext } from "@k12/db";

const bodySchema = z.object({
  action: z.enum(["pass", "fix", "reject"]),
  subject: z.string().trim().min(1).max(40).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  source: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(200).optional(),
  note: z.string().trim().max(500).optional(),
  confirm: z.literal(true),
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
    const result = await bulkReviewQuestions(
      ctx,
      {
        subject: body.subject,
        status: body.status,
        source: body.source,
        q: body.q,
      },
      body.action,
      body.note,
    );
    return ok(result, requestId);
  });
}
