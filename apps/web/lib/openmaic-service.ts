import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  db,
  externalRefs,
  jobs,
  openmaicOwnerBindings,
  withTenant,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  OPENMAIC_CONTRACT_VERSION,
  assertOwnerBinding,
  classifyRunSnapshot,
  decideRunRetry,
  isAllowedOpenmaicSecretRef,
  type OpenmaicContractError,
  type OpenmaicOwnerBinding,
} from "@k12/domain";

import { writeAudit } from "./audit";
import { isOpenmaicGenerationEnabled } from "./features";
import {
  createContentItem,
  submitContentReview,
  type ContentBlock,
} from "./content-service";
import {
  fetchOpenmaicRun,
  generateOpenmaicClassroom,
  retryOpenmaicRun,
  uploadOpenmaicMaterial,
} from "./openmaic-client";
import {
  archiveOpenmaicClassroom,
  archiveOpenmaicMaterial,
} from "./openmaic-archive";

const CONTENT_ROLES = ["owner", "admin", "content_editor"] as const;
const ADMIN_ROLES = ["owner", "admin"] as const;
const MAX_MATERIAL_BYTES = 20 * 1024 * 1024;

type BindingRow = typeof openmaicOwnerBindings.$inferSelect;

type GenerationPayload = {
  title: string;
  requirement: string;
  materialIds: string[];
  ownerBindingId: string;
  upstreamVersion: string;
};

type GenerationResult = {
  upstreamJobId?: string;
  runId?: string;
  pollUrl?: string;
  pollIntervalMs?: number;
  state?: "pending" | "succeeded" | "succeeded_with_warning" | "failed";
  warning?: string | null;
  retryable?: boolean;
  classroomId?: string;
  url?: string | null;
  scenesCount?: number | null;
  contentId?: string;
  contentVersionId?: string;
  lastPollError?: string;
};

export type OpenmaicGenerationView = {
  id: string;
  status: string;
  title: string;
  requirement: string;
  materialIds: string[];
  attempts: number;
  maxAttempts: number;
  error: string | null;
  runId: string | null;
  state: string | null;
  warning: string | null;
  retryable: boolean;
  classroomId: string | null;
  url: string | null;
  contentId: string | null;
  createdAt: string;
};

export type OpenmaicBindingView = {
  upstreamBaseUrl: string;
  upstreamVersion: string;
  ownerKey: string;
  authMode: string;
  secretRef: string | null;
  status: string;
};

function requireContentRole(ctx: TenantContext): void {
  if (!CONTENT_ROLES.includes(ctx.role as (typeof CONTENT_ROLES)[number])) {
    throw new AppError(
      "FORBIDDEN",
      "只有内容编辑、管理员或所有者可以生成互动课",
      403,
    );
  }
}

function requireAdmin(ctx: TenantContext): void {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以配置 OpenMAIC", 403);
  }
}

function toOwnerBinding(row: BindingRow): OpenmaicOwnerBinding & {
  id: string;
  secretRef: string | null;
} {
  return {
    id: row.id,
    orgId: row.orgId,
    ownerKey: row.ownerKey,
    upstreamBaseUrl: row.upstreamBaseUrl,
    upstreamVersion: row.upstreamVersion,
    authMode: row.authMode as OpenmaicOwnerBinding["authMode"],
    status: row.status as OpenmaicOwnerBinding["status"],
    secretRef: row.secretRef,
  };
}

function validateBinding(
  binding: OpenmaicOwnerBinding,
): void {
  try {
    assertOwnerBinding(binding, {
      orgId: binding.orgId,
      contractVersion: OPENMAIC_CONTRACT_VERSION,
    });
  } catch (error) {
    const contractError = error as OpenmaicContractError;
    throw new AppError(
      "VALIDATION_ERROR",
      contractError.message,
      400,
      contractError.issues,
    );
  }
}

async function loadBinding(ctx: TenantContext): Promise<
  OpenmaicOwnerBinding & { id: string; secretRef: string | null }
> {
  const [row] = await db
    .select()
    .from(openmaicOwnerBindings)
    .where(eq(openmaicOwnerBindings.orgId, ctx.orgId))
    .limit(1);

  if (!row) {
    throw new AppError(
      "VALIDATION_ERROR",
      "尚未配置 OpenMAIC 绑定，请先在机构后台添加",
      400,
    );
  }

  const binding = toOwnerBinding(row);
  validateBinding(binding);
  return binding;
}

async function loadBindingById(
  orgId: string,
  bindingId: string,
): Promise<OpenmaicOwnerBinding & { id: string; secretRef: string | null }> {
  const [row] = await db
    .select()
    .from(openmaicOwnerBindings)
    .where(
      and(
        eq(openmaicOwnerBindings.id, bindingId),
        eq(openmaicOwnerBindings.orgId, orgId),
      ),
    )
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "OpenMAIC 绑定不存在", 404);
  }

  const binding = toOwnerBinding(row);
  validateBinding(binding);
  return binding;
}

function toView(row: typeof jobs.$inferSelect): OpenmaicGenerationView {
  const payload = row.payload as GenerationPayload;
  const result = (row.result ?? {}) as GenerationResult;
  return {
    id: row.id,
    status: row.status,
    title: payload.title ?? "",
    requirement: payload.requirement ?? "",
    materialIds: payload.materialIds ?? [],
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    error: row.error,
    runId: result.runId ?? null,
    state: result.state ?? null,
    warning: result.warning ?? null,
    retryable: result.retryable === true,
    classroomId: result.classroomId ?? null,
    url: result.url ?? null,
    contentId: result.contentId ?? null,
    createdAt: row.createdAt,
  };
}

async function loadJob(
  ctx: TenantContext,
  jobId: string,
): Promise<typeof jobs.$inferSelect> {
  const [row] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!row || row.orgId !== ctx.orgId) {
    throw new AppError("NOT_FOUND", "生成任务不存在", 404);
  }
  return row;
}

async function updateJob(
  jobId: string,
  values: Partial<typeof jobs.$inferInsert>,
): Promise<void> {
  await db.update(jobs).set(values).where(eq(jobs.id, jobId));
}

export async function getOpenmaicBinding(
  ctx: TenantContext,
): Promise<OpenmaicBindingView> {
  requireAdmin(ctx);
  const [row] = await db
    .select()
    .from(openmaicOwnerBindings)
    .where(eq(openmaicOwnerBindings.orgId, ctx.orgId))
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "尚未配置 OpenMAIC 绑定", 404);
  }

  return {
    upstreamBaseUrl: row.upstreamBaseUrl,
    upstreamVersion: row.upstreamVersion,
    ownerKey: row.ownerKey,
    authMode: row.authMode,
    secretRef: row.secretRef,
    status: row.status,
  };
}

export async function saveOpenmaicBinding(
  ctx: TenantContext,
  input: {
    upstreamBaseUrl: string;
    upstreamVersion: string;
    ownerKey: string;
    authMode: "host_credential" | "fixed_owner" | "cookie_isolated";
    secretRef?: string | null;
    status?: "active" | "disabled";
  },
): Promise<OpenmaicBindingView> {
  requireAdmin(ctx);

  const candidate: OpenmaicOwnerBinding = {
    orgId: ctx.orgId,
    upstreamBaseUrl: input.upstreamBaseUrl.replace(/\/$/, ""),
    upstreamVersion: input.upstreamVersion,
    ownerKey: input.ownerKey.trim(),
    authMode: input.authMode,
    status: input.status ?? "active",
  };
  validateBinding(candidate);

  if (
    input.secretRef &&
    !isAllowedOpenmaicSecretRef(
      input.secretRef,
      process.env.OPENMAIC_ALLOWED_SECRET_REFS,
    )
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "secretRef 只允许引用 OPENMAIC_ 前缀的白名单环境变量",
      400,
    );
  }

  const [existing] = await db
    .select({ id: openmaicOwnerBindings.id })
    .from(openmaicOwnerBindings)
    .where(
      and(
        eq(openmaicOwnerBindings.orgId, ctx.orgId),
        eq(openmaicOwnerBindings.upstreamBaseUrl, candidate.upstreamBaseUrl),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .update(openmaicOwnerBindings)
      .set({
        upstreamVersion: candidate.upstreamVersion,
        ownerKey: candidate.ownerKey,
        authMode: candidate.authMode,
        secretRef: input.secretRef ?? null,
        status: candidate.status,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(openmaicOwnerBindings.id, existing.id));
  } else {
    await db.insert(openmaicOwnerBindings).values({
      orgId: ctx.orgId,
      upstreamBaseUrl: candidate.upstreamBaseUrl,
      upstreamVersion: candidate.upstreamVersion,
      ownerKey: candidate.ownerKey,
      authMode: candidate.authMode,
      secretRef: input.secretRef ?? null,
      status: candidate.status,
    });
  }

  await withTenant(ctx, (tx) =>
    writeAudit(tx, "openmaic.binding_saved", "openmaic_binding", candidate.upstreamBaseUrl, {
      ownerKey: candidate.ownerKey,
      authMode: candidate.authMode,
      upstreamVersion: candidate.upstreamVersion,
    }),
  );

  return {
    upstreamBaseUrl: candidate.upstreamBaseUrl,
    upstreamVersion: candidate.upstreamVersion,
    ownerKey: candidate.ownerKey,
    authMode: candidate.authMode,
    secretRef: input.secretRef ?? null,
    status: candidate.status,
  };
}

export async function uploadMaterial(
  ctx: TenantContext,
  input: { bytes: Uint8Array; filename: string; mime: string },
): Promise<{ materialId: string }> {
  requireContentRole(ctx);
  if (input.bytes.byteLength === 0) {
    throw new AppError("VALIDATION_ERROR", "素材不能为空", 400);
  }
  if (input.bytes.byteLength > MAX_MATERIAL_BYTES) {
    throw new AppError("VALIDATION_ERROR", "素材超过 20MB 限制", 413);
  }

  const binding = await loadBinding(ctx);
  const result = await uploadOpenmaicMaterial(binding, input);
  const archive = await archiveOpenmaicMaterial({
    orgId: ctx.orgId,
    materialId: result.materialId,
    filename: input.filename,
    mime: input.mime,
    bytes: input.bytes,
  });
  await withTenant(ctx, (tx) =>
    writeAudit(tx, "openmaic.material_uploaded", "material", result.materialId, {
      filename: input.filename,
      mime: input.mime,
      bytes: input.bytes.byteLength,
      archiveStatus: archive.status,
      archiveKey: archive.key,
      archiveError: archive.reason ?? null,
    }),
  );
  return result;
}

export async function createGeneration(
  ctx: TenantContext,
  input: { title: string; requirement: string; materialIds?: string[] },
): Promise<OpenmaicGenerationView> {
  requireContentRole(ctx);
  if (!isOpenmaicGenerationEnabled()) {
    throw new AppError("FEATURE_DISABLED", "互动课生成未开启", 503);
  }
  const binding = await loadBinding(ctx);
  const materialIds = input.materialIds ?? [];

  const jobId = randomUUID();
  const now = new Date().toISOString();
  const payload: GenerationPayload = {
    title: input.title.trim(),
    requirement: input.requirement.trim(),
    materialIds,
    ownerBindingId: binding.id,
    upstreamVersion: binding.upstreamVersion,
  };

  await db.insert(jobs).values({
    id: jobId,
    orgId: ctx.orgId,
    type: "openmaic.generate",
    status: "running",
    payload,
    result: {},
    attempts: 0,
    maxAttempts: 3,
    startedAt: now,
    createdBy: ctx.userId,
  });

  let generated;
  try {
    generated = await generateOpenmaicClassroom(binding, {
      requirement: payload.requirement,
      materialIds,
    });
  } catch (error) {
    const message = (error as Error).message;
    await updateJob(jobId, {
      status: "failed",
      error: message,
      finishedAt: new Date().toISOString(),
    });
    throw new AppError("AI_UNAVAILABLE", message, 502);
  }

  const result: GenerationResult = {
    upstreamJobId: generated.jobId,
    runId: generated.runId,
    pollUrl: generated.pollUrl,
    pollIntervalMs: generated.pollIntervalMs,
    state: "pending",
    retryable: false,
  };
  await updateJob(jobId, { result });

  await withTenant(ctx, (tx) =>
    writeAudit(tx, "openmaic.generation_started", "job", jobId, {
      runId: generated.runId,
      materialCount: materialIds.length,
    }),
  );

  return toView(await loadJob(ctx, jobId));
}

async function materializeContent(
  ctx: TenantContext,
  jobRow: typeof jobs.$inferSelect,
  binding: OpenmaicOwnerBinding & { id: string },
  result: GenerationResult,
  state: "succeeded" | "succeeded_with_warning",
): Promise<{ contentId: string; contentVersionId: string }> {
  const payload = jobRow.payload as GenerationPayload;
  const warning = result.warning ?? null;
  const blocks: ContentBlock[] = [
    {
      type: "text",
      text: `OpenMAIC 互动课：${payload.requirement.slice(0, 300)}`,
    },
    {
      type: "interactive",
      classroomId: result.classroomId as string,
      url: result.url ?? null,
      warning,
    },
  ];

  return withTenant(ctx, async (tx) => {
    const detail = await createContentItem(tx, ctx, {
      title: payload.title,
      type: "interactive_lesson",
      description: warning
        ? `OpenMAIC 生成完成，但带警告：${warning}`
        : "OpenMAIC 生成的互动课，等待教研审核",
      visibility: "org",
      source: "openmaic",
      license: `openmaic@${binding.upstreamVersion}`,
      blocks,
    });

    const reviewed = await submitContentReview(tx, ctx, detail.id);

    await tx.insert(externalRefs).values({
      contentItemId: detail.id,
      provider: "openmaic",
      providerInstance: binding.id,
      externalId: result.classroomId as string,
      url: result.url ?? null,
      metadata: {
        runId: result.runId ?? null,
        warning,
        scenesCount: result.scenesCount ?? null,
      },
    });

    await writeAudit(
      tx,
      state === "succeeded_with_warning"
        ? "openmaic.generation_succeeded_with_warning"
        : "openmaic.generation_succeeded",
      "content",
      detail.id,
      { jobId: jobRow.id, runId: result.runId ?? null, warning },
    );

    const version = reviewed.versions.find(
      (item) => item.id === reviewed.publishedVersionId,
    );
    return {
      contentId: detail.id,
      contentVersionId: version?.id ?? reviewed.versions[0]?.id ?? "",
    };
  });
}

async function pollJob(
  ctx: TenantContext,
  jobRow: typeof jobs.$inferSelect,
): Promise<void> {
  const result = (jobRow.result ?? {}) as GenerationResult;
  const payload = jobRow.payload as GenerationPayload;
  if (!result.runId || !result.pollUrl) {
    await updateJob(jobRow.id, {
      status: "failed",
      error: "missing_run_reference",
      finishedAt: new Date().toISOString(),
    });
    return;
  }

  const binding = await loadBindingById(jobRow.orgId, payload.ownerBindingId);

  let snapshot;
  try {
    snapshot = await fetchOpenmaicRun(binding, result.pollUrl);
  } catch (error) {
    // 单次网络失败不判定失败，保留任务继续轮询。
    await updateJob(jobRow.id, {
      result: { ...result, lastPollError: (error as Error).message },
    });
    return;
  }

  const terminal = classifyRunSnapshot(snapshot);

  if (terminal.state === "pending") {
    await updateJob(jobRow.id, {
      result: { ...result, state: "pending", lastPollError: undefined },
    });
    return;
  }

  if (terminal.state === "failed") {
    await updateJob(jobRow.id, {
      status: "failed",
      error: terminal.reason,
      finishedAt: new Date().toISOString(),
      result: {
        ...result,
        state: "failed",
        retryable: terminal.retryable,
      },
    });
    await withTenant(ctx, (tx) =>
      writeAudit(tx, "openmaic.generation_failed", "job", jobRow.id, {
        runId: result.runId ?? null,
        reason: terminal.reason,
        retryable: terminal.retryable,
      }),
    );
    return;
  }

  const content = await materializeContent(
    ctx,
    jobRow,
    binding,
    {
      ...result,
      classroomId: terminal.classroomId,
      url: terminal.url,
      scenesCount: terminal.scenesCount,
      warning: terminal.warning,
    },
    terminal.state,
  );

  await updateJob(jobRow.id, {
    status: "succeeded",
    error: null,
    finishedAt: new Date().toISOString(),
    result: {
      ...result,
      state: terminal.state,
      classroomId: terminal.classroomId,
      url: terminal.url,
      scenesCount: terminal.scenesCount,
      warning: terminal.warning,
      retryable: false,
      contentId: content.contentId,
      contentVersionId: content.contentVersionId,
    },
  });

  const archive = await archiveOpenmaicClassroom({
    orgId: ctx.orgId,
    binding,
    jobId: jobRow.id,
    runId: result.runId ?? null,
    classroomId: terminal.classroomId,
    url: terminal.url,
    scenesCount: terminal.scenesCount,
    warning: terminal.warning,
  });
  await withTenant(ctx, (tx) =>
    writeAudit(
      tx,
      "openmaic.classroom_archived",
      "classroom",
      terminal.classroomId,
      {
        jobId: jobRow.id,
        status: archive.status,
        key: archive.key,
        reason: archive.reason ?? null,
      },
    ),
  );
}

export async function getGeneration(
  ctx: TenantContext,
  jobId: string,
): Promise<OpenmaicGenerationView> {
  requireContentRole(ctx);
  let row = await loadJob(ctx, jobId);
  if (row.status === "running") {
    await pollJob(ctx, row);
    row = await loadJob(ctx, jobId);
  }
  return toView(row);
}

export async function retryGeneration(
  ctx: TenantContext,
  jobId: string,
): Promise<OpenmaicGenerationView> {
  requireContentRole(ctx);
  if (!isOpenmaicGenerationEnabled()) {
    throw new AppError("FEATURE_DISABLED", "互动课生成未开启", 503);
  }
  const row = await loadJob(ctx, jobId);
  if (row.status !== "failed") {
    throw new AppError("CONFLICT", "只有失败的任务可以重试", 409);
  }

  const result = (row.result ?? {}) as GenerationResult;
  const decision = decideRunRetry({
    retryable: result.retryable === true,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
  });
  if (!decision.retry) {
    throw new AppError("CONFLICT", `任务不可重试：${decision.reason}`, 409);
  }

  const payload = row.payload as GenerationPayload;
  const binding = await loadBindingById(row.orgId, payload.ownerBindingId);
  await retryOpenmaicRun(binding, result.runId as string);

  await updateJob(jobId, {
    status: "running",
    attempts: row.attempts + 1,
    error: null,
    finishedAt: null,
    result: { ...result, state: "pending", retryable: false },
  });

  await withTenant(ctx, (tx) =>
    writeAudit(tx, "openmaic.generation_retried", "job", jobId, {
      runId: result.runId ?? null,
      attempt: row.attempts + 1,
    }),
  );

  return toView(await loadJob(ctx, jobId));
}
