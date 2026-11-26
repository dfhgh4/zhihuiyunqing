import { createHash, randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import {
  contentItems,
  contentKnowledgePoints,
  contentReviews,
  contentVersions,
  lessonBlocks,
  lessons,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError, LICENSE_STATUSES, isLicenseUsable, type LicenseStatus } from "@k12/domain";

import { applyContentVersionTransition } from "./content-transition-service";

export const CONTENT_TYPES = [
  "micro_lesson",
  "interactive_lesson",
  "question_set",
  "audio",
  "worksheet",
  "report_template",
] as const;

export type ContentType = (typeof CONTENT_TYPES)[number];

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "formula"; latex: string }
  | { type: "image"; assetId?: string; url?: string }
  | {
      type: "interactive";
      classroomId: string;
      url?: string | null;
      warning?: string | null;
    };

export const CONTENT_SOURCES = [
  "teacher",
  "ai",
  "upstream",
  "openmaic",
] as const;

export type ContentSource = (typeof CONTENT_SOURCES)[number];

const CONTENT_MANAGER_ROLES = ["owner", "admin", "content_editor"] as const;
const CONTENT_AUTHOR_ROLES = [...CONTENT_MANAGER_ROLES, "teacher"] as const;
const VISIBILITIES = ["private", "org"] as const;
export const CONTENT_STATUSES = ["draft", "review", "published", "archived"] as const;

export type ContentItemSummary = {
  id: string;
  title: string;
  type: string;
  description: string | null;
  status: string;
  visibility: string;
  source: string;
  license: string | null;
  licenseStatus: string;
  version: number;
  publishedVersionId: string | null;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export type ContentVersionView = {
  id: string;
  version: number;
  snapshot: unknown;
  contentHash: string;
  createdAt: string;
};

export type ContentReviewView = {
  id: string;
  contentVersionId: string;
  status: string;
  comment: string | null;
  reviewerId: string;
  createdAt: string;
};

export type ContentDetail = ContentItemSummary & {
  lessonId: string | null;
  versions: ContentVersionView[];
  reviews: ContentReviewView[];
};

type ContentItemRow = typeof contentItems.$inferSelect;
type ContentVersionRow = typeof contentVersions.$inferSelect;
type ContentReviewRow = typeof contentReviews.$inferSelect;

/** 教师可以创建自己班级的备课草稿；审核与发布仍由内容管理员负责。 */
function requireContentAuthor(ctx: TenantContext): void {
  if (!CONTENT_AUTHOR_ROLES.includes(ctx.role as (typeof CONTENT_AUTHOR_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "当前角色不能管理内容", 403);
  }
}

function requireContentManager(ctx: TenantContext): void {
  if (!CONTENT_MANAGER_ROLES.includes(ctx.role as (typeof CONTENT_MANAGER_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有内容管理员可以审核或发布内容", 403);
  }
}

/** 教师只能读取、修改和提交自己创建的内容。 */
function assertContentOwnership(
  ctx: TenantContext,
  item: ContentItemRow,
): void {
  if (ctx.role === "teacher" && item.createdBy !== ctx.userId) {
    throw new AppError("FORBIDDEN", "只能管理自己创建的备课草稿", 403);
  }
}

function toSummary(row: ContentItemRow): ContentItemSummary {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    description: row.description,
    status: row.status,
    visibility: row.visibility,
    source: row.source,
    license: row.license,
    licenseStatus: row.licenseStatus,
    version: row.version,
    publishedVersionId: row.publishedVersionId,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  };
}

function toVersion(row: ContentVersionRow): ContentVersionView {
  return {
    id: row.id,
    version: row.version,
    snapshot: row.snapshot,
    contentHash: row.contentHash,
    createdAt: row.createdAt,
  };
}

function toReview(row: ContentReviewRow): ContentReviewView {
  return {
    id: row.id,
    contentVersionId: row.contentVersionId,
    status: row.status,
    comment: row.comment,
    reviewerId: row.reviewerId,
    createdAt: row.createdAt,
  };
}

function hashSnapshot(snapshot: unknown): string {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

function snapshotBlocks(snapshot: unknown): ContentBlock[] {
  const blocks = (snapshot as { blocks?: unknown })?.blocks;
  return Array.isArray(blocks) ? (blocks as ContentBlock[]) : [];
}

function estimateDuration(blocks: readonly ContentBlock[]): number {
  const seconds = blocks.reduce((sum, block) => {
    if (block.type === "text") {
      return sum + Math.min(90, Math.max(15, Math.ceil(block.text.length / 6)));
    }
    return sum + 15;
  }, 0);
  return Math.max(30, seconds);
}

function isLessonType(type: string): boolean {
  return type === "micro_lesson" || type === "interactive_lesson";
}

async function syncLessonBlocks(
  tx: RuntimeTransaction,
  lessonId: string,
  blocks: readonly ContentBlock[],
): Promise<void> {
  await tx.delete(lessonBlocks).where(eq(lessonBlocks.lessonId, lessonId));
  if (blocks.length === 0) return;
  await tx.insert(lessonBlocks).values(
    blocks.map((block, index) => ({
      lessonId,
      orderIndex: index,
      type: block.type,
      content: block,
      assetId: block.type === "image" ? (block.assetId ?? null) : null,
    })),
  );
}

async function ensureLesson(
  tx: RuntimeTransaction,
  contentItemId: string,
  type: string,
  snapshot: unknown,
): Promise<string | null> {
  if (!isLessonType(type)) return null;
  const lessonId = randomUUID();
  const blocks = snapshotBlocks(snapshot);
  await tx.insert(lessons).values({
    id: lessonId,
    contentItemId,
    format: type === "micro_lesson" ? "micro" : "interactive",
    script: snapshot as Record<string, unknown>,
    durationSec: estimateDuration(blocks),
    language: "zh-CN",
  });
  await syncLessonBlocks(tx, lessonId, blocks);
  return lessonId;
}

function validateBlocks(blocks: readonly ContentBlock[]): void {
  for (const block of blocks) {
    if (block.type === "image" && !block.assetId && !block.url) {
      throw new AppError("VALIDATION_ERROR", "图片块需要 assetId 或 url", 400);
    }
    if (block.type === "interactive" && !block.classroomId?.trim()) {
      throw new AppError("VALIDATION_ERROR", "互动课块需要 classroomId", 400);
    }
  }
}

function buildSnapshot(input: {
  title: string;
  type: string;
  description: string | null;
  blocks: readonly ContentBlock[];
}) {
  return {
    title: input.title,
    type: input.type,
    description: input.description,
    blocks: input.blocks,
  };
}

async function requireItem(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<ContentItemRow> {
  const [row] = await tx
    .select()
    .from(contentItems)
    .where(
      and(eq(contentItems.id, contentId), eq(contentItems.ownerOrgId, ctx.orgId)),
    )
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "内容不存在", 404);
  }
  return row;
}

async function latestVersion(
  tx: RuntimeTransaction,
  item: ContentItemRow,
): Promise<ContentVersionRow> {
  const [row] = await tx
    .select()
    .from(contentVersions)
    .where(
      and(
        eq(contentVersions.contentItemId, item.id),
        eq(contentVersions.version, item.version),
      ),
    )
    .limit(1);
  if (!row) {
    throw new AppError("INTERNAL_ERROR", "内容版本缺失", 500);
  }
  return row;
}

export async function listContentItems(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  status?: (typeof CONTENT_STATUSES)[number],
): Promise<ContentItemSummary[]> {
  requireContentAuthor(ctx);
  const conditions = [eq(contentItems.ownerOrgId, ctx.orgId)];
  if (status) conditions.push(eq(contentItems.status, status));
  if (ctx.role === "teacher") {
    conditions.push(eq(contentItems.createdBy, ctx.userId));
  }
  const rows = await tx
    .select()
    .from(contentItems)
    .where(and(...conditions))
    .orderBy(desc(contentItems.updatedAt))
    .limit(100);
  return rows.map(toSummary);
}

export async function getContentDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<ContentDetail> {
  requireContentAuthor(ctx);
  const item = await requireItem(tx, ctx, contentId);
  assertContentOwnership(ctx, item);

  const versions = await tx
    .select()
    .from(contentVersions)
    .where(eq(contentVersions.contentItemId, item.id))
    .orderBy(desc(contentVersions.version));

  const reviews = await tx
    .select()
    .from(contentReviews)
    .where(eq(contentReviews.contentItemId, item.id))
    .orderBy(desc(contentReviews.createdAt));

  const [lesson] = await tx
    .select({ id: lessons.id })
    .from(lessons)
    .where(eq(lessons.contentItemId, item.id))
    .limit(1);

  return {
    ...toSummary(item),
    lessonId: lesson?.id ?? null,
    versions: versions.map(toVersion),
    reviews: reviews.map(toReview),
  };
}

export async function createContentItem(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    title: string;
    type: ContentType;
    description?: string;
    visibility?: (typeof VISIBILITIES)[number];
    source?: ContentSource;
    subjectId?: string;
    license?: string;
    knowledgePointIds?: string[];
    blocks: ContentBlock[];
  },
): Promise<ContentDetail> {
  requireContentAuthor(ctx);
  if (!CONTENT_TYPES.includes(input.type)) {
    throw new AppError("VALIDATION_ERROR", "内容类型不合法", 400);
  }
  // 教师草稿需进入机构审核流程，统一为机构可见。
  const visibility =
    ctx.role === "teacher" ? "org" : (input.visibility ?? "private");
  if (!VISIBILITIES.includes(visibility)) {
    throw new AppError("VALIDATION_ERROR", "可见范围只能是 private 或 org", 400);
  }
  const source = input.source ?? "teacher";
  if (!CONTENT_SOURCES.includes(source)) {
    throw new AppError("VALIDATION_ERROR", "内容来源不合法", 400);
  }
  validateBlocks(input.blocks);

  const snapshot = buildSnapshot({
    title: input.title,
    type: input.type,
    description: input.description ?? null,
    blocks: input.blocks,
  });

  const contentId = randomUUID();
  // 注意：content_items 的 SELECT 策略调用 SECURITY DEFINER 函数，
  // INSERT ... RETURNING 会用语句开始时的快照检查新行，导致误判 42501。
  // 因此显式生成 id、不使用 RETURNING，随后用新语句读取详情。
  await tx.insert(contentItems).values({
    id: contentId,
    ownerOrgId: ctx.orgId,
    type: input.type,
    title: input.title,
    description: input.description ?? null,
    subjectId: input.subjectId ?? "math",
    visibility,
    status: "draft",
    source,
    license: input.license ?? null,
    licenseStatus: source === "upstream" ? "unknown" : "valid",
    version: 1,
    createdBy: ctx.userId,
    payload: {},
  });

  await tx.insert(contentVersions).values({
    contentItemId: contentId,
    version: 1,
    snapshot,
    contentHash: hashSnapshot(snapshot),
    createdBy: ctx.userId,
  });

  const kpIds = [...new Set(input.knowledgePointIds ?? [])].filter(Boolean);
  if (kpIds.length > 0) {
    await tx.insert(contentKnowledgePoints).values(
      kpIds.map((knowledgePointId, index) => ({
        contentId,
        knowledgePointId,
        isPrimary: index === 0,
      })),
    );
  }

  // 微课/互动课同时创建 lesson 骨架；blocks 在发布时同步到已发布版本。
  await ensureLesson(tx, contentId, input.type, snapshot);

  return getContentDetail(tx, ctx, contentId);
}

export async function createContentVersion(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
  input: {
    blocks: ContentBlock[];
    title?: string;
    description?: string;
  },
): Promise<ContentDetail> {
  requireContentAuthor(ctx);
  const item = await requireItem(tx, ctx, contentId);
  assertContentOwnership(ctx, item);
  if (ctx.role === "teacher" && item.status !== "draft") {
    throw new AppError("CONFLICT", "审核中的内容不能修改", 409);
  }
  const nextVersion = item.version + 1;
  const title = input.title ?? item.title;
  const description =
    input.description !== undefined ? input.description : item.description;
  validateBlocks(input.blocks);

  const snapshot = buildSnapshot({
    title,
    type: item.type,
    description: description ?? null,
    blocks: input.blocks,
  });

  await tx.insert(contentVersions).values({
    contentItemId: item.id,
    version: nextVersion,
    snapshot,
    contentHash: hashSnapshot(snapshot),
    createdBy: ctx.userId,
  });

  await tx
    .update(contentItems)
    .set({
      title,
      description: description ?? null,
      version: nextVersion,
      status: "draft",
      updatedAt: new Date().toISOString(),
    })
    .where(eq(contentItems.id, item.id));

  return getContentDetail(tx, ctx, item.id);
}

export async function submitContentReview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<ContentDetail> {
  requireContentManager(ctx);
  const item = await requireItem(tx, ctx, contentId);
  const version = await latestVersion(tx, item);

  const [pending] = await tx
    .select()
    .from(contentReviews)
    .where(
      and(
        eq(contentReviews.contentVersionId, version.id),
        eq(contentReviews.status, "pending"),
      ),
    )
    .limit(1);

  if (!pending) {
    await tx.insert(contentReviews).values({
      orgId: ctx.orgId,
      contentItemId: item.id,
      contentVersionId: version.id,
      reviewerId: ctx.userId,
      status: "pending",
      comment: null,
    });
  }

  await tx
    .update(contentItems)
    .set({ status: "review", updatedAt: new Date().toISOString() })
    .where(eq(contentItems.id, item.id));

  return getContentDetail(tx, ctx, item.id);
}

export async function reviewContent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
  input: {
    decision: "approved" | "rejected" | "changes_requested";
    comment?: string;
  },
): Promise<ContentDetail> {
  requireContentManager(ctx);
  const item = await requireItem(tx, ctx, contentId);
  const version = await latestVersion(tx, item);

  if (item.status !== "review") {
    throw new AppError("CONFLICT", "内容不在待审核状态", 409);
  }

  await tx.insert(contentReviews).values({
    orgId: ctx.orgId,
    contentItemId: item.id,
    contentVersionId: version.id,
    reviewerId: ctx.userId,
    status: input.decision,
    comment: input.comment ?? null,
  });

  await tx
    .update(contentItems)
    .set({
      status: input.decision === "approved" ? "review" : "draft",
      reviewedBy: input.decision === "approved" ? ctx.userId : null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(contentItems.id, item.id));

  return getContentDetail(tx, ctx, item.id);
}

export async function publishContent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<ContentDetail> {
  requireContentManager(ctx);
  const item = await requireItem(tx, ctx, contentId);
  if (
    !isLicenseUsable(
      item.licenseStatus,
      process.env.CONTENT_USAGE_SCOPE ?? "personal",
    )
  ) {
    throw new AppError(
      "CONFLICT",
      "许可状态未确认或不可用，不能发布；请先更新授权状态",
      409,
    );
  }
  const version = await latestVersion(tx, item);

  const [approved] = await tx
    .select()
    .from(contentReviews)
    .where(
      and(
        eq(contentReviews.contentVersionId, version.id),
        eq(contentReviews.status, "approved"),
      ),
    )
    .orderBy(desc(contentReviews.createdAt))
    .limit(1);

  if (!approved) {
    throw new AppError("CONFLICT", "发布前必须先审核通过当前版本", 409);
  }

  const previousVersionId = item.publishedVersionId;

  await tx
    .update(contentItems)
    .set({
      status: "published",
      publishedVersionId: version.id,
      publishedAt: new Date().toISOString(),
      reviewedBy: approved.reviewerId,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(contentItems.id, item.id));

  // 新版本发布：已开始的路径任务继续旧版本，未开始的指向新版本。
  if (previousVersionId && previousVersionId !== version.id) {
    await applyContentVersionTransition(tx, ctx, {
      contentItemId: item.id,
      fromVersionId: previousVersionId,
      toVersionId: version.id,
      mode: "continue",
      reason: "publish_new_version",
    });
  }

  // 发布后把 lesson_blocks 同步到该版本；历史版本进度仍指向旧版本。
  const [lesson] = await tx
    .select({ id: lessons.id })
    .from(lessons)
    .where(eq(lessons.contentItemId, item.id))
    .limit(1);
  if (lesson) {
    const blocks = snapshotBlocks(version.snapshot);
    await tx
      .update(lessons)
      .set({
        script: version.snapshot as Record<string, unknown>,
        durationSec: estimateDuration(blocks),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lessons.id, lesson.id));
    await syncLessonBlocks(tx, lesson.id, blocks);
  }

  return getContentDetail(tx, ctx, item.id);
}

export async function archiveContent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<ContentDetail> {
  requireContentManager(ctx);
  const item = await requireItem(tx, ctx, contentId);

  await tx
    .update(contentItems)
    .set({ status: "archived", updatedAt: new Date().toISOString() })
    .where(eq(contentItems.id, item.id));

  return getContentDetail(tx, ctx, item.id);
}

/** 更新授权状态：与审核状态分开记录（PRD §14.3）。 */
export async function setContentLicenseStatus(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
  licenseStatus: LicenseStatus,
): Promise<ContentDetail> {
  requireContentManager(ctx);
  if (!LICENSE_STATUSES.includes(licenseStatus)) {
    throw new AppError("VALIDATION_ERROR", "许可状态不合法", 400);
  }
  const item = await requireItem(tx, ctx, contentId);

  await tx
    .update(contentItems)
    .set({ licenseStatus, updatedAt: new Date().toISOString() })
    .where(eq(contentItems.id, item.id));

  return getContentDetail(tx, ctx, item.id);
}
