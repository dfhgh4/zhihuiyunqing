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
