import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import { createGeneration } from "@/lib/openmaic-service";

const schema = z.object({
  title: z.string().trim().min(2).max(120),
  requirement: z.string().trim().min(5).max(2000),
  materialIds: z.array(z.string().trim().min(1).max(100)).max(10).optional(),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const generation = await createGeneration(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
      },
      body,
    );
    return ok({ generation }, requestId, 201);
  });
}
