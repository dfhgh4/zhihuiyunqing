import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { bindExistingStudent } from "@/lib/class-service";
import { apiHandler, ok, readJson } from "@/lib/http";

const schema = z.object({
  channel: z.enum(["email", "phone"]),
  subject: z.string().trim().min(3).max(200),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const student = await bindExistingStudent(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
        requestId,
      },
      id,
      body,
    );
    return ok({ student }, requestId, 201);
  });
}
