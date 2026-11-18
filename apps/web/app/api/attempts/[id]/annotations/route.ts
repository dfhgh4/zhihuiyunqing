import { z } from "zod";

import {
  createAttemptAnnotation,
  listAttemptAnnotations,
} from "@/lib/annotation-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  body: z.string().min(1).max(2000),
  visibility: z.enum(["private", "guardian", "teacher"]).default("private"),
  clientAnnotationId: z.string().min(1).max(120).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const annotations = await withSessionTenant(async (ctx, tx) =>
      listAttemptAnnotations(tx, ctx, id),
    );
    return ok({ annotations }, requestId);
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      createAttemptAnnotation(tx, ctx, id, body),
    );
    return ok(result, requestId, result.duplicate ? 200 : 201);
  });
}
