import { deeptutorConfigured } from "@/lib/deeptutor";
import { requireSession } from "@/lib/auth";
import { apiHandler, ok } from "@/lib/http";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    await requireSession();
    return ok({ configured: deeptutorConfigured() }, requestId);
  });
}
