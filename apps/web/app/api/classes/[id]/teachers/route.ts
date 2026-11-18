import { z } from "zod";

import { addTeacher } from "@/lib/class-service";
import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";

const schema = z.object({
  email: z.string().trim().email().max(200),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const member = await addTeacher(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
        requestId,
      },
      id,
      body.email,
    );
    return ok({ member }, requestId, 201);
  });
}
