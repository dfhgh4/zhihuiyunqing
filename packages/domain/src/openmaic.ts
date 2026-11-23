/**
 * OpenMAIC 适配器契约（G0-3）
 *
 * 仅包含纯函数与类型，不发起网络请求；M3 的适配器必须复用这些判断，
 * 避免把 warning 当成功、把未知状态当成功、或把上游 owner 当成 org_id。
 */

export const OPENMAIC_CONTRACT_VERSION = "2026-11-01";

export const OPENMAIC_ENDPOINTS = {
  materials: "/api/materials",
  generateClassroom: "/api/generate-classroom",
  runDetail: (runId: string) => `/api/generation-runs/${runId}`,
  retry: (runId: string) => `/api/generation-runs/${runId}/retry`,
  stageDetail: (stageId: string) => `/api/stages/${stageId}`,
} as const;

export type OpenmaicRunStatus = "queued" | "running" | "succeeded" | "failed";

export type OpenmaicRunResult = {
  classroomId?: string;
  url?: string;
  scenesCount?: number;
  warning?: string | null;
};

export type OpenmaicRunSnapshot = {
  status: string;
  retryable?: boolean;
  warning?: string | null;
  result?: OpenmaicRunResult | null;
};

export type OpenmaicTerminalState =
  | { state: "pending" }
  | {
      state: "succeeded";
      classroomId: string;
      url: string | null;
      scenesCount: number | null;
      warning: null;
    }
  | {
      state: "succeeded_with_warning";
      classroomId: string;
      url: string | null;
      scenesCount: number | null;
      warning: string;
    }
  | { state: "failed"; retryable: boolean; reason: string };

const RUN_STATUSES: readonly string[] = ["queued", "running", "succeeded", "failed"];

/**
 * 上游状态映射：
 * - 未知状态、缺 classroomId、契约字段缺失 → failed，不当作成功。
 * - succeeded 但带 warning → succeeded_with_warning，warning 必须落库并进入人工审核。
 */
export function classifyRunSnapshot(snapshot: OpenmaicRunSnapshot): OpenmaicTerminalState {
  if (!RUN_STATUSES.includes(snapshot.status)) {
    return { state: "failed", retryable: false, reason: "unknown_status" };
  }
  if (snapshot.status === "queued" || snapshot.status === "running") {
    return { state: "pending" };
  }
  if (snapshot.status === "failed") {
    return {
      state: "failed",
      retryable: snapshot.retryable === true,
      reason: "upstream_failed",
    };
  }

  const result = snapshot.result ?? {};
  const classroomId = result.classroomId?.trim();
  if (!classroomId) {
    return { state: "failed", retryable: false, reason: "missing_classroom_id" };
  }

  const warning = (result.warning ?? snapshot.warning ?? "").trim();
  const base = {
    classroomId,
    url: result.url?.trim() || null,
    scenesCount:
      typeof result.scenesCount === "number" && Number.isFinite(result.scenesCount)
        ? result.scenesCount
        : null,
  };

  if (warning) {
    return { state: "succeeded_with_warning", ...base, warning };
  }
  return { state: "succeeded", ...base, warning: null };
}

export type OpenmaicOwnerBinding = {
  orgId: string;
  ownerKey: string;
  upstreamBaseUrl: string;
  upstreamVersion: string;
  authMode: "host_credential" | "fixed_owner" | "cookie_isolated";
  status: "active" | "disabled";
};

export type OwnerBindingIssue =
  | "org_mismatch"
  | "disabled"
  | "missing_owner_key"
  | "version_mismatch"
  | "invalid_base_url"
  | "invalid_auth_mode";

export type OwnerBindingValidation =
  | { ok: true }
  | { ok: false; issues: OwnerBindingIssue[] };

const AUTH_MODES: readonly string[] = [
  "host_credential",
  "fixed_owner",
  "cookie_isolated",
];

function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "0.0.0.0" ||
    hostname === "::1"
  );
}

/**
 * 显式 owner 绑定校验：上游 owner 不等于 org_id，必须逐项匹配。
 * 非本机地址必须是 https；http 仅允许本地服务。
 */
export function validateOwnerBinding(
  binding: OpenmaicOwnerBinding,
  expected: { orgId: string; contractVersion: string },
): OwnerBindingValidation {
  const issues: OwnerBindingIssue[] = [];

  if (binding.orgId !== expected.orgId) issues.push("org_mismatch");
  if (binding.status !== "active") issues.push("disabled");
  if (!binding.ownerKey.trim()) issues.push("missing_owner_key");
  if (binding.upstreamVersion !== expected.contractVersion) {
    issues.push("version_mismatch");
  }
  if (!AUTH_MODES.includes(binding.authMode)) issues.push("invalid_auth_mode");

  try {
    const url = new URL(binding.upstreamBaseUrl);
    const httpAllowed = url.protocol === "http:" && isLocalHost(url.hostname);
    if (url.protocol !== "https:" && !httpAllowed) {
      issues.push("invalid_base_url");
    }
  } catch {
    issues.push("invalid_base_url");
  }

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

export class OpenmaicContractError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = "OpenmaicContractError";
    this.issues = issues;
  }
}

const SECRET_REF_PATTERN = /^OPENMAIC_[A-Z0-9_]+$/;

/**
 * 只允许引用 OPENMAIC_ 前缀的环境变量；可通过 OPENMAIC_ALLOWED_SECRET_REFS
 * 进一步收敛为显式白名单，避免把数据库/会话密钥当作上游凭据外发。
 */
export function isAllowedOpenmaicSecretRef(
  ref: string,
  allowlist?: string,
): boolean {
  const trimmed = ref.trim();
  if (!SECRET_REF_PATTERN.test(trimmed)) return false;
  const allowed = (allowlist ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return allowed.length === 0 || allowed.includes(trimmed);
}

/**
 * 轮询 URL 必须与上游同源：禁止上游返回绝对跨源地址后继续携带凭据请求。
 */
export function resolveSameOriginPollUrl(
  baseUrl: string,
  pollUrl: string,
): string {
  const base = new URL(baseUrl);
  const resolved = new URL(pollUrl, `${baseUrl.replace(/\/$/, "")}/`);
  if (resolved.origin !== base.origin) {
    throw new OpenmaicContractError("OpenMAIC pollUrl 必须与上游同源", [
      "cross_origin_poll_url",
    ]);
  }
  return resolved.toString();
}

export function assertOwnerBinding(
  binding: OpenmaicOwnerBinding,
  expected: { orgId: string; contractVersion: string },
): void {
  const result = validateOwnerBinding(binding, expected);
  if (!result.ok) {
    throw new OpenmaicContractError("OpenMAIC owner 绑定不合法", result.issues);
  }
}

/**
 * 轮询退避：1s、2s、4s… 上限 30s。
 * worker 可在该值上叠加 ±20% 抖动，避免同时重试。
 */
export function nextPollDelayMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {},
): number {
  const base = options.baseMs ?? 1000;
  const max = options.maxMs ?? 30_000;
  const safeAttempt = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  return Math.min(max, base * 2 ** Math.min(safeAttempt - 1, 10));
}

export type RetryDecision = {
  retry: boolean;
  reason: string;
};

/**
 * 只有上游明确 retryable=true 且未超过次数上限才允许重试；
 * 重试必须使用上游 run retry，禁止重新提交整门课。
 */
export function decideRunRetry(input: {
  retryable: boolean;
  attempts: number;
  maxAttempts: number;
}): RetryDecision {
  if (!input.retryable) {
    return { retry: false, reason: "not_retryable" };
  }
  if (input.attempts >= input.maxAttempts) {
    return { retry: false, reason: "max_attempts_reached" };
  }
  return { retry: true, reason: "upstream_retry" };
}

export function assertContractVersion(upstreamVersion: string): void {
  if (upstreamVersion !== OPENMAIC_CONTRACT_VERSION) {
    throw new OpenmaicContractError(
      `OpenMAIC 契约版本不匹配：expected=${OPENMAIC_CONTRACT_VERSION} actual=${upstreamVersion}`,
      ["version_mismatch"],
    );
  }
}

/**
 * 启动期校验 `OPENMAIC_UPSTREAM_VERSION`：
 * - 未设置：视为未启用全局默认，跳过（per-org binding 仍逐个校验）；
 * - 已设置且与契约版本不一致：抛错，让进程启动失败。
 */
export function assertOpenmaicUpstreamVersion(
  env: Record<string, string | undefined> = process.env,
): { checked: boolean } {
  const configured = env.OPENMAIC_UPSTREAM_VERSION?.trim();
  if (!configured) return { checked: false };
  if (configured !== OPENMAIC_CONTRACT_VERSION) {
    throw new Error(
      `OPENMAIC_UPSTREAM_VERSION=${configured} 与契约版本 ${OPENMAIC_CONTRACT_VERSION} 不一致，拒绝启动。`,
    );
  }
  return { checked: true };
}
