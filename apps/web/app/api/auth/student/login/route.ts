import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { loginStudent } from "@/lib/student-auth";

const schema = z.object({
  orgSlug: z.string().trim().min(2).max(40),
  studentCode: z.string().trim().min(2).max(40),
  password: z.string().min(1).max(72),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const session = await loginStudent(body);
    return ok({ ...session }, requestId);
  });
}
