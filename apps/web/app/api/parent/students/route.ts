import { listGuardianStudents } from "@/lib/guardian-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const students = await withSessionTenant(async (_ctx, tx) =>
      listGuardianStudents(tx),
    );
    return ok({ students }, requestId);
  });
}
