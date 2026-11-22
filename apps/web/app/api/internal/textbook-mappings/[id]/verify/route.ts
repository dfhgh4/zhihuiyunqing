import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import { assertQuestionReviewer } from "@/lib/question-review-service";
import { reviewTextbookMapping } from "@/lib/textbook-mapping-service";
import type { TenantContext } from "@k12/db";

const bodySchema = z.object({
  action: z.enum(["verify", "unverify"]),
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
    const mapping = await reviewTextbookMapping(ctx, id, body.action, body.note);
    return ok({ mapping }, requestId);
  });
}
