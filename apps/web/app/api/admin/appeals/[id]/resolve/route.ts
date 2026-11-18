import { z } from "zod";

import { resolveAppeal } from "@/lib/appeal-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  status: z.enum(["accepted", "rejected"]),
  resolution: z.string().trim().min(2).max(1000),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    await withSessionTenant(async (ctx, tx) =>
      resolveAppeal(tx, ctx, id, body),
    );
    return ok({ resolved: true }, requestId);
  });
}
