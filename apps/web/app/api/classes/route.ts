import { z } from "zod";

import { createClass, listClasses } from "@/lib/class-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  grade: z.number().int().min(1).max(12),
  subjectId: z.string().trim().min(1).max(40).optional(),
  academicYear: z.string().trim().max(20).optional(),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const classes = await withSessionTenant(async (ctx, tx) =>
      listClasses(tx, ctx),
    );
    return ok({ classes }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = createSchema.parse(await readJson(request));
    const klass = await withSessionTenant(async (ctx, tx) =>
      createClass(tx, ctx, body),
    );
    return ok({ class: klass }, requestId, 201);
  });
}
