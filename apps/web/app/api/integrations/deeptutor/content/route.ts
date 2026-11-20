import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { z } from "zod";

import {
  contentItems,
  contentVersions,
  memberships,
  subjects,
  withTenant,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "@/lib/audit";
import { verifyDeeptutorSyncRequest } from "@/lib/deeptutor-sync";
import { apiHandler, ok } from "@/lib/http";

const CONTENT_TYPES = [
  "micro_lesson",
  "interactive_lesson",
  "question_set",
  "audio",
  "worksheet",
  "report_template",
] as const;
const STAFF_ROLES = ["owner", "admin", "teacher", "content_editor"] as const;

const bodySchema = z.object({
  contentId: z.string().uuid(),
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
  type: z.enum(CONTENT_TYPES),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  subjectId: z.string().trim().max(40).default("math"),
  visibility: z.enum(["private", "org"]).default("private"),
  payload: z.record(z.unknown()).default({}),
});

/**
 * DeepTutor 生成内容回传：只允许机构教职工写入，一律以 draft 进入审核，
 * 不会自动发布。contentId 作为幂等键。
 */
export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const rawBody = await request.text();
    verifyDeeptutorSyncRequest(request, rawBody);
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      throw new AppError("VALIDATION_ERROR", "请求体必须是合法 JSON", 400);
    }
    const body = bodySchema.parse(parsedBody);

    if (JSON.stringify(body.payload).length > 1_000_000) {
      throw new AppError("VALIDATION_ERROR", "内容 payload 过大", 400);
    }

    const [subject] = await withTenant(
      { orgId: body.orgId, userId: body.userId, role: "student" },
      (tx) =>
        tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(eq(subjects.id, body.subjectId))
          .limit(1),
    );
    if (!subject) {
      throw new AppError("VALIDATION_ERROR", "学科不存在", 400);
    }

    const memberRows = await withTenant(
      { orgId: body.orgId, userId: body.userId, role: "student" },
      (tx) =>
        tx
          .select({ role: memberships.role, status: memberships.status })
          .from(memberships)
          .where(
            and(eq(memberships.orgId, body.orgId), eq(memberships.userId, body.userId)),
          ),
    );
    const role = STAFF_ROLES.find((candidate) =>
      memberRows.some((row) => row.role === candidate && row.status === "active"),
    );
    if (!role) {
      throw new AppError("FORBIDDEN", "仅机构教师或管理员可回传生成内容", 403);
    }

    const snapshot = {
      title: body.title,
      type: body.type,
      description: body.description ?? null,
      blocks: [],
      origin: "deeptutor",
      payload: body.payload,
    };
    const contentHash = createHash("sha256")
      .update(JSON.stringify(snapshot))
      .digest("hex");

    const { duplicate } = await withTenant(
      { orgId: body.orgId, userId: body.userId, role } satisfies TenantContext,
      async (tx) => {
        // 注意：content_items 的 SELECT 策略调用 SECURITY DEFINER 函数，
        // INSERT ... RETURNING 会用语句开始时的快照检查新行而误报 42501，
        // 因此不使用 RETURNING，插入后再用新语句读取。
        await tx
          .insert(contentItems)
          .values({
            id: body.contentId,
            ownerOrgId: body.orgId,
            type: body.type,
            title: body.title,
            description: body.description ?? null,
            subjectId: body.subjectId,
            visibility: body.visibility,
            status: "draft",
            source: "ai",
            version: 1,
            createdBy: body.userId,
            payload: { origin: "deeptutor", ...body.payload },
          })
          .onConflictDoNothing();

        const [item] = await tx
          .select({ id: contentItems.id })
          .from(contentItems)
          .where(eq(contentItems.id, body.contentId))
          .limit(1);
        if (!item) {
          throw new AppError("CONFLICT", "内容写入失败，请重试", 409);
        }

        const insertedVersions = await tx
          .insert(contentVersions)
          .values({
            contentItemId: body.contentId,
            version: 1,
            snapshot,
            contentHash,
            createdBy: body.userId,
          })
          .onConflictDoNothing({
            target: [contentVersions.contentItemId, contentVersions.version],
          })
          .returning({ id: contentVersions.id });

        if (insertedVersions.length === 0) {
          return { duplicate: true };
        }

        await writeAudit(tx, "deeptutor.content_received", "content_item", body.contentId, {
          type: body.type,
          title: body.title,
          visibility: body.visibility,
        });
        return { duplicate: false };
      },
    );

    return ok(
      {
        ok: true,
        contentId: body.contentId,
        duplicate,
        status: "draft",
      },
      requestId,
      duplicate ? 200 : 201,
    );
  });
}
