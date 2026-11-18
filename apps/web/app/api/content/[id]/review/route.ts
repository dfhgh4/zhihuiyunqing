import { reviewContentSchema } from "@/lib/content-schemas";
import { reviewContent } from "@/lib/content-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = reviewContentSchema.parse(await readJson(request));
    const detail = await withSessionTenant(async (ctx, tx) =>
      reviewContent(tx, ctx, id, body),
    );
    return ok({ content: detail }, requestId);
  });
}
