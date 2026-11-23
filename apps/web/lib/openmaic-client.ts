import { randomUUID } from "node:crypto";

import {
  OPENMAIC_CONTRACT_VERSION,
  OPENMAIC_ENDPOINTS,
  isAllowedOpenmaicSecretRef,
  resolveSameOriginPollUrl,
  type OpenmaicOwnerBinding,
  type OpenmaicRunSnapshot,
} from "@k12/domain";

const DEFAULT_TIMEOUT_MS = 20_000;

export type OpenmaicGenerateResponse = {
  jobId: string;
  runId: string;
  status: string;
  pollUrl: string;
  pollIntervalMs: number;
};

function resolveSecret(secretRef: string | null): string {
  if (secretRef) {
    if (
      !isAllowedOpenmaicSecretRef(
        secretRef,
        process.env.OPENMAIC_ALLOWED_SECRET_REFS,
      )
    ) {
      throw new Error(`OpenMAIC secretRef 不在白名单：${secretRef}`);
    }
    if (process.env[secretRef]) {
      return process.env[secretRef] as string;
    }
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(`缺少 OpenMAIC 密钥环境变量：${secretRef ?? "(未配置 secretRef)"}`);
  }
  return process.env.OPENMAIC_DEV_SECRET ?? "dev-openmaic-secret";
}

function headers(binding: OpenmaicOwnerBinding & { secretRef?: string | null }): Record<string, string> {
  return {
    "x-owner-key": binding.ownerKey,
    authorization: `Bearer ${resolveSecret(binding.secretRef ?? null)}`,
    "x-openmaic-contract-version": OPENMAIC_CONTRACT_VERSION,
  };
}

function timeoutMs(): number {
  const parsed = Number(process.env.OPENMAIC_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  context: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (error) {
    throw new Error(`OpenMAIC ${context} 网络失败：${(error as Error).message}`);
  }

  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenMAIC ${context} 返回 ${response.status}：${text.slice(0, 300)}`,
    );
  }
  if (!body || typeof body !== "object") {
    throw new Error(`OpenMAIC ${context} 响应不是合法 JSON`);
  }
  return body as T;
}

export async function uploadOpenmaicMaterial(
  binding: OpenmaicOwnerBinding & { secretRef?: string | null },
  input: { bytes: Uint8Array; filename: string; mime: string },
): Promise<{ materialId: string }> {
  const response = await requestJson<{ materialId?: string }>(
    `${binding.upstreamBaseUrl.replace(/\/$/, "")}${OPENMAIC_ENDPOINTS.materials}`,
    {
      method: "POST",
      headers: {
        ...headers(binding),
        "content-type": input.mime,
        "x-material-filename": encodeURIComponent(input.filename),
      },
      body: input.bytes as unknown as BodyInit,
    },
    "素材上传",
  );

  if (!response.materialId?.trim()) {
    throw new Error("OpenMAIC 素材上传未返回 materialId");
  }
  return { materialId: response.materialId };
}

export async function generateOpenmaicClassroom(
  binding: OpenmaicOwnerBinding & { secretRef?: string | null },
  input: { requirement: string; materialIds: string[] },
): Promise<OpenmaicGenerateResponse> {
  const response = await requestJson<Partial<OpenmaicGenerateResponse>>(
    `${binding.upstreamBaseUrl.replace(/\/$/, "")}${OPENMAIC_ENDPOINTS.generateClassroom}`,
    {
      method: "POST",
      headers: { ...headers(binding), "content-type": "application/json" },
      body: JSON.stringify({
        requirement: input.requirement,
        materialIds: input.materialIds,
      }),
    },
    "生成课堂",
  );

  if (
    !response.runId?.trim() ||
    !response.jobId?.trim() ||
    !response.pollUrl?.trim()
  ) {
    throw new Error("OpenMAIC 生成响应缺少 jobId/runId/pollUrl");
  }

  return {
    jobId: response.jobId,
    runId: response.runId,
    status: response.status ?? "queued",
    pollUrl: response.pollUrl,
    pollIntervalMs:
      typeof response.pollIntervalMs === "number" && response.pollIntervalMs > 0
        ? response.pollIntervalMs
        : 1000,
  };
}

function resolvePollUrl(baseUrl: string, pollUrl: string): string {
  return resolveSameOriginPollUrl(baseUrl, pollUrl);
}

export async function fetchOpenmaicRun(
  binding: OpenmaicOwnerBinding & { secretRef?: string | null },
  pollUrl: string,
): Promise<OpenmaicRunSnapshot> {
  return requestJson<OpenmaicRunSnapshot>(
    resolvePollUrl(binding.upstreamBaseUrl, pollUrl),
    { method: "GET", headers: headers(binding) },
    "轮询任务",
  );
}

export async function retryOpenmaicRun(
  binding: OpenmaicOwnerBinding & { secretRef?: string | null },
  runId: string,
): Promise<void> {
  await requestJson<Record<string, unknown>>(
    `${binding.upstreamBaseUrl.replace(/\/$/, "")}${OPENMAIC_ENDPOINTS.retry(runId)}`,
    {
      method: "POST",
      headers: { ...headers(binding), "content-type": "application/json" },
      body: JSON.stringify({ commandId: randomUUID() }),
    },
    "重试任务",
  );
}

/** 读取课堂文档（能力式访问：持有 stageId 即可读、不可写），用于产物转存。 */
export async function fetchOpenmaicStage(
  binding: OpenmaicOwnerBinding & { secretRef?: string | null },
  stageId: string,
): Promise<unknown> {
  return requestJson<unknown>(
    `${binding.upstreamBaseUrl.replace(/\/$/, "")}${OPENMAIC_ENDPOINTS.stageDetail(stageId)}`,
    { method: "GET", headers: headers(binding) },
    "读取课堂产物",
  );
}
