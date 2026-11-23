/**
 * S3/MinIO 对象备份与恢复（R4-6）。
 *
 * 用法：
 *   node scripts/s3-backup.mjs --dry-run
 *   node scripts/s3-backup.mjs --out=backups/s3-2026-11-22
 *   node scripts/s3-backup.mjs --restore=backups/s3-2026-11-22
 *
 * 备份：列出 bucket 全部对象，下载到本地目录，写 manifest（key/size/etag/sha256）。
 * 恢复：按 manifest 把本地对象上传回 bucket。
 * 未配置 S3 时以退出码 2 结束，避免误以为备份成功。
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

function createClient() {
  return new S3Client({
    endpoint: requireEnv("S3_ENDPOINT"),
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? "true") === "true",
    credentials: {
      accessKeyId: requireEnv("S3_ACCESS_KEY"),
      secretAccessKey: requireEnv("S3_SECRET_KEY"),
    },
  });
}

async function listAll(client, bucket, prefix) {
  const keys = [];
  let token;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix || undefined,
        ContinuationToken: token,
      }),
    );
    for (const item of page.Contents ?? []) {
      if (item.Key && !item.Key.endsWith("/")) keys.push(item);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

function safePath(root, key) {
  const base = resolve(root);
  const target = resolve(base, ...key.split("/").filter(Boolean));
  if (target !== base && !target.startsWith(`${base}${sep}`)) {
    throw new Error(`对象键越界：${key}`);
  }
  return target;
}

async function streamToBuffer(body) {
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function backup() {
  const bucket = requireEnv("S3_BUCKET");
  const prefix = argValue("prefix");
  const out = resolve(
    argValue("out") ?? `backups/s3-${new Date().toISOString().replace(/[:.]/g, "-")}`,
  );
  const dryRun = process.argv.includes("--dry-run");
  const client = createClient();
  const objects = await listAll(client, bucket, prefix ?? "");
  console.log(`[s3-backup] bucket=${bucket} objects=${objects.length} dry-run=${dryRun}`);
  if (dryRun) return;

  const manifest = {
    bucket,
    createdAt: new Date().toISOString(),
    prefix: prefix ?? null,
    objects: [],
  };
  mkdirSync(out, { recursive: true });
  for (const object of objects) {
    if (!object.Key) continue;
    const response = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: object.Key }),
    );
    const buffer = await streamToBuffer(response.Body);
    const target = safePath(out, object.Key);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, buffer);
    manifest.objects.push({
      key: object.Key,
      size: buffer.length,
      etag: object.ETag ?? null,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    });
  }
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`[s3-backup] 完成：${manifest.objects.length} 个对象 -> ${out}`);
}

async function restore() {
  const dir = resolve(argValue("restore") ?? "");
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`manifest 不存在：${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bucket = process.env.S3_BUCKET ?? manifest.bucket;
  const client = createClient();
  let restored = 0;
  for (const item of manifest.objects ?? []) {
    const source = safePath(dir, item.key);
    if (!existsSync(source)) throw new Error(`备份文件缺失：${source}`);
    const body = readFileSync(source);
    const sha256 = createHash("sha256").update(body).digest("hex");
    if (sha256 !== item.sha256) throw new Error(`校验和不一致：${item.key}`);
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: item.key,
        Body: body,
      }),
    );
    restored += 1;
  }
  console.log(`[s3-backup] 恢复完成：${restored} 个对象 -> ${bucket}`);
}

const restoreDir = argValue("restore");
try {
  if (restoreDir) {
    await restore();
  } else {
    await backup();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[s3-backup] ${message}`);
  process.exitCode = message.startsWith("缺少环境变量") ? 2 : 1;
}
