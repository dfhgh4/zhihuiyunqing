import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { recordLessonEvent } from "@/lib/lesson-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  token: z.string().min(20).max(200),
  seq: z.number().int().min(1).max(1_000_000),
  type: z.enum([
    "lesson.started",
    "lesson.progress",
    "lesson.heartbeat",
    "lesson.completed",
  ]),
  visible: z.boolean().optional(),
  blockIndex: z.number().int().min(0).max(500).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      recordLessonEvent(tx, ctx, id, body),
    );
    const status = result.completion && !result.completion.ok ? 409 : 200;
    return ok(result, requestId, status);
  });
}
