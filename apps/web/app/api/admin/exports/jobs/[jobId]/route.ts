import { z } from "zod";

import { getExportJobFile } from "@/lib/export-job-service";
import { apiHandler } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({ jobId: z.string().uuid() });

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { jobId } = paramsSchema.parse(await context.params);
    const file = await withSessionTenant((ctx, tx) =>
      getExportJobFile(tx, ctx, jobId),
    );
    return new Response(file.body, {
      status: 200,
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${file.filename}"`,
        "x-request-id": requestId,
      },
    });
  });
}
