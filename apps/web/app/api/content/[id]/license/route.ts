import { z } from "zod";

import { setContentLicenseStatus } from "@/lib/content-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  licenseStatus: z.enum(["unknown", "valid", "noncommercial", "invalid"]),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const detail = await withSessionTenant(async (ctx, tx) =>
      setContentLicenseStatus(tx, ctx, id, body.licenseStatus),
    );
    return ok({ content: detail }, requestId);
  });
}
