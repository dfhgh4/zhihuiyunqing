import { z } from "zod";

import { acceptGuardianInvitation } from "@/lib/guardian-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const acceptSchema = z.object({
  token: z.string().trim().min(20).max(200),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = acceptSchema.parse(await readJson(request));
    const result = await withSessionTenant(async (_ctx, tx) =>
      acceptGuardianInvitation(tx, body.token),
    );
    return ok({ accepted: true, ...result }, requestId);
  });
}
