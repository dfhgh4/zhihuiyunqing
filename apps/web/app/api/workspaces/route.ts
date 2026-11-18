import { eq } from "drizzle-orm";
import { z } from "zod";

import { auditLog, db, memberships, orgs } from "@k12/db";
import { AppError } from "@k12/domain";

import {
  listWorkspaces,
  requireSession,
  switchWorkspace,
} from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";

const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,31}$/, "机构编码只能包含小写字母、数字和连字符"),
  type: z.enum(["school", "training"]).default("school"),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const workspaces = await listWorkspaces(session.userId);
    return ok({ workspaces }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const body = createSchema.parse(await readJson(request));

    const [existing] = await db
      .select({ id: orgs.id })
      .from(orgs)
      .where(eq(orgs.slug, body.slug))
      .limit(1);
    if (existing) {
      throw new AppError("CONFLICT", "该机构编码已被使用", 409);
    }

    const org = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(orgs)
        .values({
          type: body.type,
          name: body.name,
          slug: body.slug,
          planId: "free",
          deploymentMode: "cloud",
        })
        .returning({
          id: orgs.id,
          name: orgs.name,
          slug: orgs.slug,
          type: orgs.type,
        });

      if (!created) {
        throw new AppError("INTERNAL_ERROR", "创建机构失败", 500);
      }

      await tx.insert(memberships).values({
        orgId: created.id,
        userId: session.userId,
        role: "owner",
        status: "active",
      });

      await tx.insert(auditLog).values({
        orgId: created.id,
        actorId: session.userId,
        action: "org.created",
        targetType: "org",
        targetId: created.id,
        after: { name: created.name, type: created.type, slug: created.slug },
      });

      return created;
    });

    const role = await switchWorkspace(
      session.sessionId,
      session.userId,
      org.id,
    );

    return ok({ org, role, activeOrgId: org.id }, requestId, 201);
  });
}
