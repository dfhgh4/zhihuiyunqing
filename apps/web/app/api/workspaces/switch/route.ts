import { z } from "zod";

import { requireSession, switchWorkspace } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";

const schema = z.object({ orgId: z.string().uuid() });

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const role = await switchWorkspace(session.sessionId, session.userId, body.orgId);
    return ok({ activeOrgId: body.orgId, role }, requestId);
  });
}
