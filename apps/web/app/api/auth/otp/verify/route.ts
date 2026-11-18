import { z } from "zod";

import { verifyOtpAndLogin } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";

const schema = z.object({
  channel: z.enum(["email", "phone"]),
  subject: z.string().min(3).max(200),
  code: z.string().min(4).max(10),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await verifyOtpAndLogin(body);
    return ok(
      {
        user: result.user,
        activeOrgId: result.orgId,
        role: result.role,
      },
      requestId,
    );
  });
}
