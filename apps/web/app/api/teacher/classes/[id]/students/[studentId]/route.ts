import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { getTeacherStudentDetail } from "@/lib/teacher-student-service";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({
  id: z.string().uuid(),
  studentId: z.string().uuid(),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; studentId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const parsed = paramsSchema.parse(await params);
    const detail = await withSessionTenant((ctx, tx) =>
      getTeacherStudentDetail(tx, ctx, parsed.id, parsed.studentId),
    );
    return ok({ detail }, requestId);
  });
}
