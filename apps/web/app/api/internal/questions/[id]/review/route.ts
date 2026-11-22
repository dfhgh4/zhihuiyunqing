import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import {
  assertQuestionReviewer,
  reviewQuestion,
} from "@/lib/question-review-service";
import type { TenantContext } from "@k12/db";

const bodySchema = z.object({
  action: z.enum(["pass", "fix", "reject"]),
  note: z.string().trim().max(500).optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };
    assertQuestionReviewer(ctx);
    const { id } = await params;
    const body = bodySchema.parse(await readJson(request));
    const question = await reviewQuestion(ctx, id, body.action, body.note);
    return ok({ question }, requestId);
  });
}
