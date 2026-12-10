/**
 * 本地 S3 兼容服务（仅开发/测试）：没有 Docker/MinIO 时替代对象存储。
 *
 * 用法：
 *   pnpm s3:dev
 *
 * 读取 .env 中的 S3_PORT / S3_BUCKET / S3_ACCESS_KEY / S3_SECRET_KEY。
 */
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import S3rver from "s3rver";

process.loadEnvFile?.(resolve(process.cwd(), ".env"));

const port = Number(process.env.S3_DEV_PORT ?? 9000);
const bucket = process.env.S3_BUCKET ?? "k12-dev";
const accessKey = process.env.S3_ACCESS_KEY ?? "S3RVER";
const secretKey = process.env.S3_SECRET_KEY ?? "S3RVER";
const directory = resolve(process.cwd(), ".data/s3");

await mkdir(directory, { recursive: true });

// s3rver 只内置 S3RVER 账号；注册 .env 中的 AccessKey 才能通过鉴权。
const require = createRequire(import.meta.url);
const { DUMMY_ACCOUNT } = require("s3rver/lib/models/account.js");
DUMMY_ACCOUNT.createKeyPair(accessKey, secretKey);

const server = new S3rver({
  port,
  address: "127.0.0.1",
  silent: false,
  directory,
  // 开发环境接受 .env 里的任意 AccessKey/SecretKey，兼容 minioadmin 默认值。
  allowMismatchedSignatures: true,
  configureBuckets: [{ name: bucket }],
});

server.run((error) => {
  if (error) {
    console.error("[s3-dev] failed:", error);
    process.exitCode = 1;
    return;
  }
  console.log(`[s3-dev] http://127.0.0.1:${port} bucket=${bucket}`);
});
