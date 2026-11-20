import { and, desc, eq } from "drizzle-orm";

import { auditLog } from "@k12/db";
import { AppError } from "@k12/domain";

import { requireSession } from "@/lib/auth";
import { apiHandler, fail, ok } from "@/lib/http";
import { uploadMaterial } from "@/lib/openmaic-service";
import { withSessionTenant } from "@/lib/tenant";

const CONTENT_ROLES = ["owner", "admin", "content_editor"] as const;

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    if (!CONTENT_ROLES.includes(session.role as (typeof CONTENT_ROLES)[number])) {
      throw new AppError("FORBIDDEN", "只有内容角色可以查看素材库", 403);
    }

    const materials = await withSessionTenant(async (ctx, tx) => {
      const rows = await tx
        .select({
          targetId: auditLog.targetId,
          after: auditLog.after,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.orgId, ctx.orgId),
            eq(auditLog.action, "openmaic.material_uploaded"),
          ),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(500);

      const seen = new Set<string>();
      const result = [];
      for (const row of rows) {
        if (!row.targetId) continue;
        if (seen.has(row.targetId)) continue;
        seen.add(row.targetId);
        const after = (row.after ?? {}) as Record<string, unknown>;
        result.push({
          materialId: row.targetId,
          filename: typeof after.filename === "string" ? after.filename : null,
          mime: typeof after.mime === "string" ? after.mime : null,
          bytes: typeof after.bytes === "number" ? after.bytes : null,
          archiveStatus: typeof after.archiveStatus === "string" ? after.archiveStatus : null,
          archiveKey: typeof after.archiveKey === "string" ? after.archiveKey : null,
          createdAt: row.createdAt,
        });
      }
      return result;
    });

    return ok({ materials }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";
    const encoded = request.headers.get("x-material-filename") ?? "material.bin";
    let filename = "material.bin";
    try {
      filename = decodeURIComponent(encoded);
    } catch {
      filename = encoded;
    }

    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > 20 * 1024 * 1024) {
      return fail("VALIDATION_ERROR", "素材超过 20MB 限制", 413, requestId);
    }

    const result = await uploadMaterial(
      {
        orgId: session.orgId,
        userId: session.userId,
        role: session.role,
      },
      {
        bytes: new Uint8Array(buffer),
        filename,
        mime: contentType,
      },
    );

    return ok({ material: result }, requestId, 201);
  });
}
