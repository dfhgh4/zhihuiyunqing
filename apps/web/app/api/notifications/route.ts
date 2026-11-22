import { apiHandler, ok } from "@/lib/http";
import { listNotifications } from "@/lib/notification-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const unreadOnly = url.searchParams.get("unread") === "1";
    const limit = Number(url.searchParams.get("limit") ?? 30);
    const result = await withSessionTenant(async (ctx, tx) =>
      listNotifications(tx, ctx, { unreadOnly, limit }),
    );
    return ok(result, requestId);
  });
}
