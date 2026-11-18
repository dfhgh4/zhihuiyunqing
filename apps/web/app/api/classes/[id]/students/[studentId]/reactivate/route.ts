import { reissueStudentActivation } from "@/lib/class-service";
import { requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; studentId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id, studentId } = await context.params;
    const session = await requireSession();
    const result = await reissueStudentActivation(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
        requestId,
      },
      id,
      studentId,
    );
    return ok({ student: result }, requestId, 201);
  });
}
