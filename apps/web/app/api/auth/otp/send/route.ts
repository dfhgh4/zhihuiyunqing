import { z } from "zod";

import { sendOtp } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import { clientIpFromHeaders } from "@/lib/rate-limit";

const schema = z.object({
  channel: z.enum(["email", "phone"]),
  subject: z.string().min(3).max(200),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await sendOtp({
      ...body,
      clientIp: clientIpFromHeaders(request.headers),
    });
    return ok({ ok: true, ...result }, requestId);
  });
}
