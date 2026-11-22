import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";
import {
  listTextbookMappings,
} from "@/lib/textbook-mapping-service";
import { assertQuestionReviewer } from "@/lib/question-review-service";
import type { TenantContext } from "@k12/db";

const querySchema = z.object({
  subject: z.string().trim().min(1).max(40).optional(),
  verified: z.enum(["true", "false"]).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };
    assertQuestionReviewer(ctx);
    const url = new URL(request.url);
    const query = querySchema.parse({
      subject: url.searchParams.get("subject") ?? undefined,
      verified: url.searchParams.get("verified") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    });
    const result = await listTextbookMappings({
      ...query,
      verified: query.verified === undefined ? undefined : query.verified === "true",
    });
    return ok(result, requestId);
  });
}
