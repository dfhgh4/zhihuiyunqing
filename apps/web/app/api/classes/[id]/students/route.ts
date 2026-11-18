import { z } from "zod";

import { inviteStudent } from "@/lib/class-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { requireSession } from "@/lib/auth";

const schema = z.object({
  name: z.string().trim().min(1).max(40),
  studentCode: z.string().trim().min(2).max(40),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const result = await inviteStudent(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
        requestId,
      },
      id,
      body,
    );
    return ok({ student: result }, requestId, 201);
  });
}
