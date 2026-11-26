import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { getMistakeBook } from "@/lib/mistake-book";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  status: z.enum(["all", "open", "corrected"]).default("all"),
  subject: z.string().min(1).max(40).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      status: url.searchParams.get("status") ?? "all",
      subject: url.searchParams.get("subject") ?? undefined,
    });

    const book = await withSessionTenant((ctx, tx) =>
      getMistakeBook(tx, ctx, {
        status: query.status,
        subjectId: query.subject ?? null,
      }),
    );

    return ok(book, requestId);
  });
}
