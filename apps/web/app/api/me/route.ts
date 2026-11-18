import { listWorkspaces, requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const workspaces = await listWorkspaces(session.userId);
    return ok(
      {
        user: session.user,
        activeOrgId: session.orgId,
        role: session.role,
        workspaces,
      },
      requestId,
    );
  });
}
