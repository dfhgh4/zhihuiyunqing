import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { captureException } from "@/lib/observability";

const bodySchema = z.object({
  message: z.string().min(1).max(2000),
  stack: z.string().max(8000).optional(),
  digest: z.string().max(200).optional(),
  path: z.string().max(500).optional(),
});

/** 客户端错误边界上报；服务端再次脱敏，不信任客户端输入。 */
export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = bodySchema.parse(await readJson(request));
    const error = new Error(body.message);
    if (body.stack) error.stack = body.stack;
    const captured = await captureException(error, {
      requestId,
      source: "client",
      route: body.path,
      extra: { digest: body.digest ?? null },
      tags: { scope: "global-error" },
    });
    return ok({ captured }, requestId);
  });
}
