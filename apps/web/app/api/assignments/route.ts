import { z } from "zod";

import { createAssignment } from "@/lib/assignment-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const createSchema = z
  .object({
    classId: z.string().uuid(),
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional(),
    knowledgePointId: z.string().trim().max(100).optional(),
    questionIds: z.array(z.string().uuid()).min(1).max(20).optional(),
    questionCount: z.number().int().min(1).max(20).optional(),
    dueAt: z.string().datetime().nullable().optional(),
  })
  .refine(
    (value) => Boolean(value.knowledgePointId) || Boolean(value.questionIds?.length),
    { message: "请选择知识点或题目" },
  );

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = createSchema.parse(await readJson(request));
    const assignment = await withSessionTenant(async (ctx, tx) =>
      createAssignment(tx, ctx, body),
    );
    return ok({ assignment }, requestId, 201);
  });
}
