import { z } from "zod";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import {
  getOpenmaicBinding,
  saveOpenmaicBinding,
} from "@/lib/openmaic-service";

const schema = z.object({
  upstreamBaseUrl: z.string().url().max(300),
  upstreamVersion: z.string().trim().min(1).max(50),
  ownerKey: z.string().trim().min(1).max(200),
  authMode: z.enum(["host_credential", "fixed_owner", "cookie_isolated"]),
  secretRef: z.string().trim().max(100).nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

function context(session: Awaited<ReturnType<typeof requireSession>>) {
  return {
    orgId: session.orgId,
    userId: session.userId,
    role: session.role,
  };
}

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const binding = await getOpenmaicBinding(context(session));
    return ok({ binding }, requestId);
  });
}

export async function PUT(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const body = schema.parse(await readJson(request));
    const binding = await saveOpenmaicBinding(context(session), body);
    return ok({ binding }, requestId);
  });
}
