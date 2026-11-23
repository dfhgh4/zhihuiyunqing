/**
 * R5-2 本地 S3 兼容服务验收（协议级真实 HTTP，不依赖云凭据）。
 *
 * 前置：s3rver 或任意 S3 兼容服务监听 S3_ENDPOINT（默认 http://127.0.0.1:4568）。
 * 用法：node scripts/s3-production-e2e.mjs
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const require = createRequire(resolve(ROOT, "apps/web/package.json"));
const {
  S3Client,
  CreateBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const ENDPOINT = process.env.S3_ENDPOINT ?? "http://127.0.0.1:4568";
const BUCKET = process.env.S3_BUCKET ?? "k12-e2e";
const ACCESS_KEY = process.env.S3_ACCESS_KEY ?? "S3RVER";
const SECRET_KEY = process.env.S3_SECRET_KEY ?? "S3RVER";
const REPORT = resolve(ROOT, "docs/reports/r5-s3-production.json");

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const client = new S3Client({
  endpoint: ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
});

async function bodyText(response) {
  const chunks = [];
  for await (const chunk of response.Body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function runBackup(args, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [resolve(ROOT, "apps/web/scripts/s3-backup.mjs"), ...args], {
      env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`备份脚本超时：${stdout} ${stderr}`));
    }, 20000);
    child.once("close", (status) => {
      clearTimeout(timer);
      resolvePromise({ status, stdout, stderr });
    });
  });
}

async function main() {
  const env = {
    ...process.env,
    S3_ENDPOINT: ENDPOINT,
    S3_BUCKET: BUCKET,
    S3_ACCESS_KEY: ACCESS_KEY,
    S3_SECRET_KEY: SECRET_KEY,
    S3_FORCE_PATH_STYLE: "true",
  };

  try {
    await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
    check("创建 bucket", true, BUCKET);
  } catch (error) {
    const name = error?.name ?? "";
    check(
      "创建 bucket",
      name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists",
      name,
    );
  }

  const objects = new Map([
    ["orgs/org-a/notes.txt", "alpha"],
    ["orgs/org-b/notes.txt", "beta"],
  ]);
  for (const [key, body] of objects) {
    await client.send(
      new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: "text/plain" }),
    );
  }
  check("上传两个租户前缀对象", true, `${objects.size}`);

  const downloaded = await client.send(
    new GetObjectCommand({ Bucket: BUCKET, Key: "orgs/org-a/notes.txt" }),
  );
  check("下载对象内容一致", (await bodyText(downloaded)) === "alpha");

  const listed = await client.send(
    new ListObjectsV2Command({ Bucket: BUCKET, Prefix: "orgs/org-a/" }),
  );
  const keys = (listed.Contents ?? []).map((item) => item.Key);
  check(
    "前缀隔离：只列出本机构对象",
    keys.length === 1 && keys[0] === "orgs/org-a/notes.txt",
    keys.join(","),
  );

  const signedUrl = await getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: BUCKET, Key: "orgs/org-a/notes.txt" }),
    { expiresIn: 2 },
  );
  const fresh = await fetch(signedUrl);
  check("签名 URL 可读取", fresh.status === 200, `status=${fresh.status}`);
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 3000));
  const expired = await fetch(signedUrl);
  check("签名 URL 到期后拒绝", expired.status === 403, `status=${expired.status}`);

  const backupDir = mkdtempSync(resolve(tmpdir(), "k12-s3-e2e-"));
  try {
    const backup = await runBackup([`--out=${backupDir}`], env);
    check("备份脚本导出对象", backup.status === 0, backup.stdout.trim().split("\n").pop());
    const manifest = JSON.parse(readFileSync(resolve(backupDir, "manifest.json"), "utf8"));
    check("manifest 记录两个对象", manifest.objects?.length === 2, `${manifest.objects?.length}`);

    for (const key of objects.keys()) {
      await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    }
    const empty = await client.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: "orgs/" }),
    );
    check("清空 bucket 后无对象", (empty.Contents?.length ?? 0) === 0);

    const restore = await runBackup([`--restore=${backupDir}`], env);
    check("恢复脚本回传对象", restore.status === 0, restore.stdout.trim().split("\n").pop());

    for (const [key, body] of objects) {
      const restored = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
      check(`恢复内容一致：${key}`, (await bodyText(restored)) === body);
    }
  } finally {
    rmSync(backupDir, { recursive: true, force: true });
  }

  const passed = checks.filter((item) => item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    endpoint: ENDPOINT,
    bucket: BUCKET,
    server: "s3rver（本地 S3 兼容服务）",
    checks,
    summary: { total: checks.length, passed, failed: checks.length - passed },
    note: "本地协议级验证；正式云 S3 仍需凭据、IAM、生命周期与域名配置。",
  };
  mkdirSync(dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT}`);
  if (passed !== checks.length) process.exit(1);
}

await main();
