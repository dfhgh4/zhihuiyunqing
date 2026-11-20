/**
 * S3/MinIO 归档清理：删除超过保留期的 OpenMAIC 归档对象。
 *
 * 用法：
 *   node apps/web/scripts/s3-archive-cleanup.mjs --dry-run
 *   node apps/web/scripts/s3-archive-cleanup.mjs --days=90
 *
 * 只处理 openmaic/ 前缀；报告写入 docs/reports/s3-archive-cleanup.json。
 * 未配置 S3 时直接退出，不报错。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const REPORT = resolve(ROOT, "docs/reports/s3-archive-cleanup.json");

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    if (process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

function argValue(prefix) {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : null;
}

function settings() {
  const endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
  const bucket = process.env.S3_BUCKET?.trim() ?? "";
  const accessKey = process.env.S3_ACCESS_KEY?.trim() ?? "";
  const secretKey = process.env.S3_SECRET_KEY?.trim() ?? "";
  if (!endpoint || !bucket || !accessKey || !secretKey) return null;
  return {
    endpoint,
    bucket,
    accessKey,
    secretKey,
    region: process.env.S3_REGION?.trim() || "us-east-1",
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  };
}

async function main() {
  loadEnv(resolve(ROOT, ".env"));

  const dryRun = process.argv.includes("--dry-run");
  const prefix = argValue("--prefix=") ?? "openmaic/";
  const days = Number(argValue("--days=") ?? process.env.S3_RETENTION_DAYS ?? 90);
  const retentionDays = Number.isFinite(days) && days > 0 ? days : 90;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

  const config = settings();
  const report = {
    generatedAt: new Date().toISOString(),
    mode: dryRun ? "dry-run" : "apply",
    prefix,
    retentionDays,
    cutoff: cutoff.toISOString(),
    configured: Boolean(config),
    scanned: 0,
    matched: 0,
    deleted: 0,
    bytes: 0,
    keys: [],
    error: null,
  };

  if (!config) {
    console.log("S3 未配置，跳过清理");
  } else {
    const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } =
      await import("@aws-sdk/client-s3");
    const client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
    });

    const expired = [];
    let token;
    try {
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: config.bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const object of page.Contents ?? []) {
          report.scanned += 1;
          if (!object.Key || !object.LastModified) continue;
          if (object.LastModified >= cutoff) continue;
          report.matched += 1;
          report.bytes += object.Size ?? 0;
          if (report.keys.length < 200) report.keys.push(object.Key);
          expired.push({ Key: object.Key });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);

      if (!dryRun) {
        for (let i = 0; i < expired.length; i += 1000) {
          const batch = expired.slice(i, i + 1000);
          if (batch.length === 0) continue;
          const result = await client.send(
            new DeleteObjectsCommand({
              Bucket: config.bucket,
              Delete: { Objects: batch, Quiet: true },
            }),
          );
          report.deleted += batch.length - (result.Errors?.length ?? 0);
        }
      }
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }
  }

  mkdirSync(dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(
    `scanned=${report.scanned} matched=${report.matched} deleted=${report.deleted} ` +
      `bytes=${report.bytes} mode=${report.mode}`,
  );
  console.log(`report: ${REPORT}`);
  if (report.error) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
