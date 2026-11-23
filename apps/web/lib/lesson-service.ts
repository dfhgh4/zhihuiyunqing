import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import {
  contentItems,
  contentVersions,
  interactiveEvents,
  learningSessions,
  lessonBlocks,
  lessonProgress,
  lessons,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  HEARTBEAT_INTERVAL_MS,
  MAX_CREDIT_SECONDS,
  SESSION_IDLE_TIMEOUT_MS,
  computeCreditSeconds,
  computeProgressPercent,
  completionRequirements,
  isCompletionSatisfied,
  nextLastPosition,
  type LessonEventType,
} from "@k12/domain";

export type LessonBlockView = {
  id: string;
  orderIndex: number;
  type: string;
  content: unknown;
  assetId: string | null;
};

export type LessonProgressView = {
  progress: number;
  lastPosition: number | null;
  completedAt: string | null;
};

export type LessonView = {
  id: string;
  title: string;
  format: string;
  durationSec: number | null;
  contentVersionId: string;
  version: number;
  source: string;
  licenseStatus: string;
  blocks: LessonBlockView[];
  progress: LessonProgressView | null;
};

export type SessionView = {
  id: string;
  status: string;
  activeSeconds: number;
  lastSeq: number;
  paused: boolean;
  endedAt: string | null;
};

export type LessonEventInput = {
  token: string;
  seq: number;
  type: LessonEventType;
  visible?: boolean;
  blockIndex?: number;
};

export type LessonEventResult = {
  session: SessionView;
  progress: LessonProgressView;
  completion?: {
    ok: boolean;
    requiredLastPosition: number;
    minActiveSeconds: number;
    activeSeconds: number;
    lastPosition: number;
    missingInteractions?: string[];
  };
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 已发布版本声明的必要交互 ID；完成前必须全部由服务端记录。 */
function requiredInteractionIds(
  blocks: readonly { type: string; content: unknown }[],
): string[] {
  const ids = new Set<string>();
  for (const block of blocks) {
    if (block.type !== "interactive") continue;
    const content = block.content as { requiredInteractionIds?: unknown };
    if (!Array.isArray(content.requiredInteractionIds)) continue;
    for (const id of content.requiredInteractionIds) {
      if (typeof id === "string" && id.trim()) ids.add(id.trim());
    }
  }
  return [...ids];
}

function nowIso(): string {
  return new Date().toISOString();
}

function toSessionView(row: {
  id: string;
  status: string;
  activeSeconds: number;
  lastSeq: number;
  pausedAt: string | null;
  endedAt: string | null;
}): SessionView {
  return {
    id: row.id,
    status: row.status,
    activeSeconds: row.activeSeconds,
    lastSeq: row.lastSeq,
    paused: row.pausedAt !== null,
    endedAt: row.endedAt,
  };
}

function toProgressView(row: {
  progress: string;
  lastPosition: number | null;
  completedAt: string | null;
} | undefined): LessonProgressView {
  return {
    progress: row ? Number(row.progress) : 0,
    lastPosition: row?.lastPosition ?? null,
    completedAt: row?.completedAt ?? null,
  };
}

async function loadLesson(
  tx: RuntimeTransaction,
  lessonId: string,
): Promise<{
  lesson: typeof lessons.$inferSelect;
  item: typeof contentItems.$inferSelect;
  version: typeof contentVersions.$inferSelect;
}> {
  const [row] = await tx
    .select({ lesson: lessons, item: contentItems })
    .from(lessons)
    .innerJoin(contentItems, eq(contentItems.id, lessons.contentItemId))
    .where(eq(lessons.id, lessonId))
    .limit(1);

  if (
    !row ||
    row.item.status !== "published" ||
    !row.item.publishedVersionId
  ) {
    throw new AppError("NOT_FOUND", "微课不存在或尚未发布", 404);
  }

  const [version] = await tx
    .select()
    .from(contentVersions)
    .where(eq(contentVersions.id, row.item.publishedVersionId))
    .limit(1);
  if (!version) {
    throw new AppError("NOT_FOUND", "微课版本不存在", 404);
  }
  return { lesson: row.lesson, item: row.item, version };
}

async function loadBlocks(
  tx: RuntimeTransaction,
  lessonId: string,
): Promise<LessonBlockView[]> {
  return tx
    .select({
      id: lessonBlocks.id,
      orderIndex: lessonBlocks.orderIndex,
      type: lessonBlocks.type,
      content: lessonBlocks.content,
      assetId: lessonBlocks.assetId,
    })
    .from(lessonBlocks)
    .where(eq(lessonBlocks.lessonId, lessonId))
    .orderBy(asc(lessonBlocks.orderIndex));
}

async function loadProgress(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  lessonId: string,
  contentVersionId: string,
): Promise<typeof lessonProgress.$inferSelect | undefined> {
  const [row] = await tx
    .select()
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.orgId, ctx.orgId),
        eq(lessonProgress.userId, ctx.userId),
        eq(lessonProgress.lessonId, lessonId),
        eq(lessonProgress.contentVersionId, contentVersionId),
      ),
    )
    .limit(1);
  return row;
}

export async function getLessonView(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  lessonId: string,
): Promise<LessonView> {
  const { lesson, item, version } = await loadLesson(tx, lessonId);
  const blocks = await loadBlocks(tx, lessonId);
  const progress = await loadProgress(tx, ctx, lessonId, version.id);

  return {
    id: lesson.id,
    title: item.title,
    format: lesson.format,
    durationSec: lesson.durationSec,
    contentVersionId: version.id,
    version: version.version,
    source: item.source,
    licenseStatus: item.licenseStatus,
    blocks,
    progress: progress ? toProgressView(progress) : null,
  };
}

export async function startLessonSession(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  lessonId: string,
): Promise<{
  session: SessionView;
  clientToken: string;
  heartbeatIntervalMs: number;
  maxCreditSeconds: number;
  minActiveSeconds: number;
  contentVersionId: string;
  blockCount: number;
}> {
  const { version } = await loadLesson(tx, lessonId);
  const blocks = await loadBlocks(tx, lessonId);
  if (blocks.length === 0) {
    throw new AppError("CONFLICT", "微课还没有可播放的内容", 409);
  }

  const now = nowIso();
  // 同一用户同一微课只保留一个 active 会话，避免并行心跳重复计时。
  await tx
    .update(learningSessions)
    .set({ status: "expired", endedAt: now, updatedAt: now })
    .where(
      and(
        eq(learningSessions.orgId, ctx.orgId),
        eq(learningSessions.userId, ctx.userId),
        eq(learningSessions.lessonId, lessonId),
        eq(learningSessions.status, "active"),
      ),
    );

  const sessionId = randomUUID();
  const clientToken = randomBytes(32).toString("base64url");

  await tx.insert(learningSessions).values({
    id: sessionId,
    orgId: ctx.orgId,
    userId: ctx.userId,
    lessonId,
    contentVersionId: version.id,
    clientTokenHash: sha256(clientToken),
    startedAt: now,
    activeSeconds: 0,
    lastSeq: 0,
    status: "active",
    pausedAt: null,
    updatedAt: now,
  });

  const requirements = completionRequirements(blocks.length);
  return {
    session: {
      id: sessionId,
      status: "active",
      activeSeconds: 0,
      lastSeq: 0,
      paused: false,
      endedAt: null,
    },
    clientToken,
    heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
    maxCreditSeconds: MAX_CREDIT_SECONDS,
    minActiveSeconds: requirements.minActiveSeconds,
    contentVersionId: version.id,
    blockCount: blocks.length,
  };
}

async function upsertProgress(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    lessonId: string;
    contentVersionId: string;
    totalBlocks: number;
    lastPosition: number;
    completed: boolean;
  },
): Promise<LessonProgressView> {
  const now = nowIso();
  const progress = computeProgressPercent({
    totalBlocks: input.totalBlocks,
    lastPosition: input.lastPosition,
    completed: input.completed,
  });

  await tx
    .insert(lessonProgress)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      lessonId: input.lessonId,
      contentVersionId: input.contentVersionId,
      progress: progress.toFixed(2),
      lastPosition: input.lastPosition,
      completedAt: input.completed ? now : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        lessonProgress.orgId,
        lessonProgress.userId,
        lessonProgress.lessonId,
        lessonProgress.contentVersionId,
      ],
      set: {
        progress: sql`greatest(${lessonProgress.progress}, excluded.progress)`,
        lastPosition: sql`greatest(coalesce(${lessonProgress.lastPosition}, 0), excluded.last_position)`,
        completedAt: sql`coalesce(${lessonProgress.completedAt}, excluded.completed_at)`,
        updatedAt: sql`now()`,
      },
    });

  const row = await loadProgress(
    tx,
    ctx,
    input.lessonId,
    input.contentVersionId,
  );
  return toProgressView(row);
}

/** 记录 iframe 上报且父页面校验通过的必要交互；重复上报幂等。 */
export async function recordInteractiveEvents(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
  input: { token: string; interactionIds: string[] },
): Promise<{ recorded: number }> {
  const [session] = await tx
    .select()
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.id, sessionId),
        eq(learningSessions.orgId, ctx.orgId),
        eq(learningSessions.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!session) {
    throw new AppError("NOT_FOUND", "学习会话不存在", 404);
  }

  const expected = Buffer.from(session.clientTokenHash, "hex");
  const actual = Buffer.from(sha256(input.token), "hex");
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    throw new AppError("FORBIDDEN", "学习会话令牌不匹配", 403);
  }
  if (session.status !== "active") {
    throw new AppError("CONFLICT", "学习会话已结束，请重新开始", 409);
  }

  const ids = [
    ...new Set(
      input.interactionIds
        .map((id) => id.trim())
        .filter((id) => id.length > 0 && id.length <= 100),
    ),
  ].slice(0, 50);
  if (ids.length === 0) {
    throw new AppError("VALIDATION_ERROR", "缺少有效的 interactionId", 400);
  }

  await tx
    .insert(interactiveEvents)
    .values(
      ids.map((interactionId) => ({
        orgId: ctx.orgId,
        userId: ctx.userId,
        sessionId: session.id,
        lessonId: session.lessonId,
        contentVersionId: session.contentVersionId,
        interactionId,
      })),
    )
    .onConflictDoNothing();

  return { recorded: ids.length };
}

export async function recordLessonEvent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  sessionId: string,
  input: LessonEventInput,
): Promise<LessonEventResult> {
  const [session] = await tx
    .select()
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.id, sessionId),
        eq(learningSessions.orgId, ctx.orgId),
        eq(learningSessions.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!session) {
    throw new AppError("NOT_FOUND", "学习会话不存在", 404);
  }

  const expected = Buffer.from(session.clientTokenHash, "hex");
  const actual = Buffer.from(sha256(input.token), "hex");
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    throw new AppError("FORBIDDEN", "学习会话令牌不匹配", 403);
  }

  if (session.status !== "active") {
    throw new AppError("CONFLICT", "学习会话已结束，请重新开始", 409);
  }

  const nowMs = Date.now();
  const lastEventMs = Date.parse(session.updatedAt);
  if (!Number.isFinite(lastEventMs)) {
    throw new AppError("INTERNAL_ERROR", "学习会话时间异常", 500);
  }

  // 暂停期间允许长时间停留；恢复后第一条事件不补记隐藏时长。
  // 超时会话不在这里改状态（抛错会回滚事务）；下一次 startSession 会将其置为 expired。
  if (
    session.pausedAt === null &&
    nowMs - lastEventMs > SESSION_IDLE_TIMEOUT_MS
  ) {
    throw new AppError("CONFLICT", "学习会话已超时，请重新开始", 409);
  }

  if (input.seq <= session.lastSeq) {
    throw new AppError("CONFLICT", "重复或乱序的学习事件已被拒绝", 409);
  }
  if (input.seq > session.lastSeq + 200) {
    throw new AppError("VALIDATION_ERROR", "学习事件序号跳跃过大", 400);
  }

  const blocks = await loadBlocks(tx, session.lessonId);
  const totalBlocks = blocks.length;
  if (totalBlocks === 0) {
    throw new AppError("CONFLICT", "微课没有可播放内容", 409);
  }

  const existingProgress = await loadProgress(
    tx,
    ctx,
    session.lessonId,
    session.contentVersionId,
  );
  let lastPosition =
    existingProgress?.lastPosition ?? null;

  const wantsProgress =
    input.type === "lesson.progress" || input.type === "lesson.completed";
  if (wantsProgress && input.blockIndex !== undefined) {
    if (
      !Number.isInteger(input.blockIndex) ||
      input.blockIndex < 0 ||
      input.blockIndex >= totalBlocks
    ) {
      throw new AppError("VALIDATION_ERROR", "blockIndex 超出范围", 400);
    }
    lastPosition = nextLastPosition({
      current: lastPosition,
      incoming: input.blockIndex,
      totalBlocks,
    });
  }
  lastPosition ??= 0;

  const visible = input.visible !== false;
  let credit = 0;
  let pausedAt: string | null = null;

  if (input.type !== "lesson.started") {
    if (!visible) {
      // 隐藏前的那段时间仍算有效；已经暂停时不再重复计时。
      credit =
        session.pausedAt === null
          ? computeCreditSeconds({ fromMs: lastEventMs, toMs: nowMs })
          : 0;
      pausedAt = new Date(nowMs).toISOString();
    } else if (session.pausedAt !== null) {
      // 从隐藏恢复：隐藏期间不计入。
      credit = 0;
    } else {
      credit = computeCreditSeconds({ fromMs: lastEventMs, toMs: nowMs });
    }
  }

  const activeSeconds = session.activeSeconds + credit;
  const now = new Date(nowMs).toISOString();

  let status: "active" | "completed" = "active";
  let endedAt: string | null = null;
  let completion: LessonEventResult["completion"];
  let completed = false;

  if (input.type === "lesson.completed") {
    const check = isCompletionSatisfied({
      totalBlocks,
      lastPosition,
      activeSeconds,
    });

    const requiredIds = requiredInteractionIds(blocks);
    let missingInteractions: string[] = [];
    if (requiredIds.length > 0) {
      const recordedRows = await tx
        .select({ interactionId: interactiveEvents.interactionId })
        .from(interactiveEvents)
        .where(
          and(
            eq(interactiveEvents.sessionId, session.id),
            eq(interactiveEvents.orgId, ctx.orgId),
            eq(interactiveEvents.userId, ctx.userId),
          ),
        );
      const recorded = new Set(recordedRows.map((row) => row.interactionId));
      missingInteractions = requiredIds.filter((id) => !recorded.has(id));
    }

    completion = {
      ...check,
      activeSeconds,
      lastPosition,
      ...(missingInteractions.length > 0 ? { missingInteractions } : {}),
    };
    completed = check.ok && missingInteractions.length === 0;
    if (completed) {
      status = "completed";
      endedAt = now;
    }
  }

  await tx
    .update(learningSessions)
    .set({
      activeSeconds,
      lastSeq: input.seq,
      status,
      endedAt,
      pausedAt,
      updatedAt: now,
    })
    .where(eq(learningSessions.id, session.id));

  const progress = await upsertProgress(tx, ctx, {
    lessonId: session.lessonId,
    contentVersionId: session.contentVersionId,
    totalBlocks,
    lastPosition,
    completed,
  });

  return {
    session: {
      id: session.id,
      status,
      activeSeconds,
      lastSeq: input.seq,
      paused: pausedAt !== null,
      endedAt,
    },
    progress,
    completion,
  };
}
