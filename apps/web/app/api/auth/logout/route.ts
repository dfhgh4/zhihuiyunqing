import { destroySession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";

export async function POST(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    await destroySession();
    return ok({ ok: true }, requestId);
  });
}
