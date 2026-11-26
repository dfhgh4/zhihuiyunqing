import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import {
  generateTeacherDraft,
  getPrepareOverview,
} from "@/lib/teacher-prepare-service";
import { withSessionTenant } from "@/lib/tenant";

const generateSchema = z.object({
  classId: z.string().uuid(),
  knowledgePointId: z.string().trim().min(1).max(80),
  title: z.string().trim().min(2).max(120),
  requirement: z.string().trim().max(1000).optional(),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant((ctx, tx) =>
      getPrepareOverview(tx, ctx),
    );
    return ok(data, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const input = generateSchema.parse(await readJson(request));
    const result = await withSessionTenant((ctx, tx) =>
      generateTeacherDraft(tx, ctx, input),
    );
    return ok(result, requestId, 201);
  });
}
