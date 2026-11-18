import { requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";
import { retryGeneration } from "@/lib/openmaic-service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await requireSession();
    const generation = await retryGeneration(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
      },
      id,
    );
    return ok({ generation }, requestId);
  });
}
