import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { searchTextbookChunks } from "@/lib/textbook-search-service";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  q: z.string().trim().min(1).max(50),
  subject: z.string().trim().min(1).max(40).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      q: url.searchParams.get("q") ?? "",
      subject: url.searchParams.get("subject") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    const results = await withSessionTenant(async (ctx) =>
      searchTextbookChunks({
        orgId: ctx.orgId,
        query: parsed.q,
        subject: parsed.subject,
        limit: parsed.limit,
      }),
    );
    return ok({ query: parsed.q, results }, requestId);
  });
}
