import { z } from "zod";

import {
  deleteAttemptAnnotation,
  updateAttemptAnnotation,
} from "@/lib/annotation-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z
  .object({
    body: z.string().min(1).max(2000).optional(),
    visibility: z.enum(["private", "guardian", "teacher"]).optional(),
  })
  .refine((value) => value.body !== undefined || value.visibility !== undefined, {
    message: "至少提供一个要修改的字段",
  });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const annotation = await withSessionTenant(async (ctx, tx) =>
      updateAttemptAnnotation(tx, ctx, id, body),
    );
    return ok({ annotation }, requestId);
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    await withSessionTenant(async (ctx, tx) =>
      deleteAttemptAnnotation(tx, ctx, id),
    );
    return ok({ deleted: true }, requestId);
  });
}
