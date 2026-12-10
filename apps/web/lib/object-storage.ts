import type { S3Client } from "@aws-sdk/client-s3";

export type ObjectStorageSettings = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
};

/**
 * S3/MinIO 配置；任一必填项为空则视为未启用。
 * 不在启动时探测端点：对象存储短暂不可用不应阻塞业务读写。
 */
export function objectStorageSettings(): ObjectStorageSettings | null {
  const endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
  const region = process.env.S3_REGION?.trim() || "us-east-1";
  const bucket = process.env.S3_BUCKET?.trim() ?? "";
  const accessKey = process.env.S3_ACCESS_KEY?.trim() ?? "";
  const secretKey = process.env.S3_SECRET_KEY?.trim() ?? "";
  if (!endpoint || !bucket || !accessKey || !secretKey) return null;
  return {
    endpoint,
    region,
    bucket,
    accessKey,
    secretKey,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  };
}

let cached: { signature: string; client: S3Client } | null = null;

async function clientFor(settings: ObjectStorageSettings): Promise<S3Client> {
  const signature = `${settings.endpoint}|${settings.region}|${settings.accessKey}|${settings.forcePathStyle}`;
  if (cached?.signature === signature) return cached.client;
  const { S3Client: Client } = await import("@aws-sdk/client-s3");
  const client = new Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    credentials: {
      accessKeyId: settings.accessKey,
      secretAccessKey: settings.secretKey,
    },
  });
  cached = { signature, client };
  return client;
}

export function sanitizeObjectKeyPart(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 200);
  return cleaned || "item";
}

/** 写入一个对象；未配置时返回 stored=false，不抛错。 */
export async function putObject(input: {
  key: string;
  body: Uint8Array;
  contentType: string;
}): Promise<{ stored: boolean }> {
  const settings = objectStorageSettings();
  if (!settings) return { stored: false };
  const { PutObjectCommand } = await import("@aws-sdk/client-s3");
  const client = await clientFor(settings);
  const timeout = Number(process.env.S3_TIMEOUT_MS ?? 5000);
  await client.send(
    new PutObjectCommand({
      Bucket: settings.bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
      ContentLength: input.body.byteLength,
    }),
    {
      abortSignal: AbortSignal.timeout(
        Number.isFinite(timeout) && timeout > 0 ? timeout : 5000,
      ),
    },
  );
  return { stored: true };
}

/**
 * 生成短期可读 URL；未配置对象存储时返回 null。
 * 有效期默认 15 分钟，限制在 60 秒至 1 小时。
 */
export async function getSignedObjectUrl(input: {
  key: string;
  expiresInSeconds?: number;
}): Promise<string | null> {
  const settings = objectStorageSettings();
  if (!settings) return null;
  const requested = Number(input.expiresInSeconds ?? 900);
  const expiresIn = Number.isFinite(requested)
    ? Math.min(3600, Math.max(60, Math.floor(requested)))
    : 900;

  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const client = await clientFor(settings);
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: settings.bucket, Key: input.key }),
    { expiresIn },
  );
}

/** 读取对象内容；未配置或对象不存在时返回 null。 */
export async function getObject(input: {
  key: string;
}): Promise<{ body: Uint8Array; contentType: string | null } | null> {
  const settings = objectStorageSettings();
  if (!settings) return null;
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = await clientFor(settings);
  try {
    const response = await client.send(
      new GetObjectCommand({ Bucket: settings.bucket, Key: input.key }),
      {
        abortSignal: AbortSignal.timeout(
          Math.max(5000, Number(process.env.S3_TIMEOUT_MS ?? 5000)),
        ),
      },
    );
    const bytes = await response.Body?.transformToByteArray();
    if (!bytes) return null;
    return {
      body: bytes,
      contentType: response.ContentType ?? null,
    };
  } catch {
    return null;
  }
}
