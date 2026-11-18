import { z } from "zod";

import {
  CONTENT_STATUSES,
  createContentItem,
  listContentItems,
} from "@/lib/content-service";
import { createContentSchema } from "@/lib/content-schemas";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const listQuerySchema = z.object({
  status: z.enum(CONTENT_STATUSES).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = listQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
    });
    const items = await withSessionTenant(async (ctx, tx) =>
      listContentItems(tx, ctx, query.status),
    );
    return ok({ items }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = createContentSchema.parse(await readJson(request));
    const detail = await withSessionTenant(async (ctx, tx) =>
      createContentItem(tx, ctx, body),
    );
    return ok({ content: detail }, requestId, 201);
  });
}
