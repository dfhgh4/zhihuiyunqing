import { z } from "zod";

import { retryAdminJob } from "@/lib/admin-job-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({ jobId: z.string().uuid() });

export async function POST(
  _request: Request,
  context: { params: Promise<{ jobId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { jobId } = paramsSchema.parse(await context.params);
    const job = await withSessionTenant((ctx, tx) =>
      retryAdminJob(tx, ctx, jobId),
    );
    return ok({ job }, requestId);
  });
}
