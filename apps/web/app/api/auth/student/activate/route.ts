import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { activateStudent } from "@/lib/student-auth";

const schema = z.object({
  orgSlug: z.string().trim().min(2).max(40),
  studentCode: z.string().trim().min(2).max(40),
  activationCode: z.string().trim().min(8).max(64),
  password: z.string().min(8).max(72),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const session = await activateStudent(body);
    return ok({ activated: true, ...session }, requestId, 201);
  });
}
