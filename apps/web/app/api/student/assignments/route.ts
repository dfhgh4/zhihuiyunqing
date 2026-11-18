import { listStudentAssignments } from "@/lib/assignment-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const assignments = await withSessionTenant(async (ctx, tx) =>
      listStudentAssignments(tx, ctx),
    );
    return ok({ assignments }, requestId);
  });
}
