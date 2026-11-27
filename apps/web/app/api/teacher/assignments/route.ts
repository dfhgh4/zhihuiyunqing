import { z } from "zod";

import { listTeacherAssignments } from "@/lib/assignment-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  status: z.string().trim().max(20).optional(),
  classId: z.string().uuid().optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      classId: url.searchParams.get("classId") ?? undefined,
    });
    const assignments = await withSessionTenant(async (ctx, tx) =>
      listTeacherAssignments(tx, ctx, query),
    );
    return ok({ assignments }, requestId);
  });
}
