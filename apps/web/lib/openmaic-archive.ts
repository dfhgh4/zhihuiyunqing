import type { OpenmaicOwnerBinding } from "@k12/domain";

import { logger } from "./logger";
import { fetchOpenmaicStage } from "./openmaic-client";
import {
  putObject,
  sanitizeObjectKeyPart,
} from "./object-storage";

export type ArchiveOutcome = {
  status: "stored" | "not_configured" | "failed";
  key: string | null;
  reason?: string;
};

type Binding = OpenmaicOwnerBinding & { secretRef?: string | null };

function failure(key: string, error: unknown): ArchiveOutcome {
  const reason =
    error instanceof Error
      ? error.message || error.name || "archive_failed"
      : String(error) || "archive_failed";
  logger.warn({ key, reason: reason.slice(0, 300) }, "openmaic archive failed");
  return { status: "failed", key, reason: reason.slice(0, 300) };
}

/** 素材上传成功后，把同一份字节转存到对象存储（失败不阻塞上传）。 */
export async function archiveOpenmaicMaterial(
  input: {
    orgId: string;
    materialId: string;
    filename: string;
    mime: string;
    bytes: Uint8Array;
  },
): Promise<ArchiveOutcome> {
  const key = `openmaic/${sanitizeObjectKeyPart(input.orgId)}/materials/${sanitizeObjectKeyPart(
    input.materialId,
  )}/${sanitizeObjectKeyPart(input.filename)}`;
  try {
    const result = await putObject({
      key,
      body: input.bytes,
      contentType: input.mime,
    });
    return result.stored
      ? { status: "stored", key }
      : { status: "not_configured", key };
  } catch (error) {
    return failure(key, error);
  }
}

/**
 * 生成成功后，把上游课堂文档与生成元数据转存为对象存储里的 JSON。
 * 上游课堂按 id 读取是能力式访问；转存后即使上游实例下线也能审计。
 */
export async function archiveOpenmaicClassroom(
  input: {
    orgId: string;
    binding: Binding;
    jobId: string;
    runId: string | null;
    classroomId: string;
    url: string | null;
    scenesCount: number | null;
    warning: string | null;
  },
): Promise<ArchiveOutcome> {
  const key = `openmaic/${sanitizeObjectKeyPart(input.orgId)}/classrooms/${sanitizeObjectKeyPart(
    input.classroomId,
  )}/document.json`;
  try {
    const document = await fetchOpenmaicStage(input.binding, input.classroomId);
    const payload = Buffer.from(
      JSON.stringify(
        {
          schemaVersion: 1,
          archivedAt: new Date().toISOString(),
          orgId: input.orgId,
          jobId: input.jobId,
          runId: input.runId,
          classroomId: input.classroomId,
          url: input.url,
          scenesCount: input.scenesCount,
          warning: input.warning,
          upstreamVersion: input.binding.upstreamVersion,
          document,
        },
        null,
        2,
      ),
      "utf8",
    );
    const result = await putObject({
      key,
      body: payload,
      contentType: "application/json",
    });
    return result.stored
      ? { status: "stored", key }
      : { status: "not_configured", key };
  } catch (error) {
    return failure(key, error);
  }
}
