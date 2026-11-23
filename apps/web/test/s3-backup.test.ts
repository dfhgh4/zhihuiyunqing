import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

type StoredObject = { body: Buffer; etag: string; lastModified: Date };

type FakeS3 = {
  port: number;
  objects: Map<string, StoredObject>;
  close: () => Promise<void>;
};

const SCRIPT = fileURLToPath(new URL("../scripts/s3-backup.mjs", import.meta.url));

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** SDK 在上传校验和开启时可能使用 aws-chunked 编码，这里还原真实对象体。 */
function decodeAwsChunked(raw: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const lineEnd = raw.indexOf("\r\n", offset);
    if (lineEnd < 0) break;
    const size = Number.parseInt(
      raw.subarray(offset, lineEnd).toString("ascii").split(";")[0]!,
      16,
    );
    if (!Number.isFinite(size) || size <= 0) break;
    const start = lineEnd + 2;
    chunks.push(raw.subarray(start, start + size));
    offset = start + size + 2;
  }
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  const encoding = String(req.headers["content-encoding"] ?? "");
  return encoding.includes("aws-chunked") ? decodeAwsChunked(raw) : raw;
}

/** 最小 S3 兼容服务：ListObjectsV2 / GetObject / PutObject / DeleteObject。 */
function startFakeS3(): Promise<FakeS3> {
  const objects = new Map<string, StoredObject>();
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const segments = url.pathname.replace(/^\//, "").split("/");
      const bucket = decodeURIComponent(segments.shift() ?? "");
      const key = segments.map(decodeURIComponent).join("/");

      if (req.method === "GET" && !key && url.searchParams.has("list-type")) {
        const prefix = url.searchParams.get("prefix") ?? "";
        const entries = [...objects.entries()]
          .filter(([objectKey]) => objectKey.startsWith(prefix))
          .sort(([a], [b]) => a.localeCompare(b));
        const contents = entries
          .map(
            ([objectKey, item]) =>
              `<Contents><Key>${escapeXml(objectKey)}</Key>` +
              `<LastModified>${item.lastModified.toISOString()}</LastModified>` +
              `<ETag>${item.etag}</ETag><Size>${item.body.length}</Size>` +
              `<StorageClass>STANDARD</StorageClass></Contents>`,
          )
          .join("");
        const xml =
          `<?xml version="1.0" encoding="UTF-8"?>` +
          `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
          `<Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix>` +
          `<KeyCount>${entries.length}</KeyCount><MaxKeys>1000</MaxKeys>` +
          `<IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`;
        res.writeHead(200, { "content-type": "application/xml" });
        res.end(xml);
        return;
      }

      if (req.method === "GET" && key) {
        const item = objects.get(key);
        if (!item) {
          res.writeHead(404, { "content-type": "application/xml" });
          res.end("<Error><Code>NoSuchKey</Code></Error>");
          return;
        }
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": item.body.length,
          etag: item.etag,
        });
        res.end(item.body);
        return;
      }

      if (req.method === "PUT" && key) {
        const body = await readBody(req);
        const etag = `"${createHash("md5").update(body).digest("hex")}"`;
        objects.set(key, { body, etag, lastModified: new Date() });
        res.writeHead(200, { etag, "content-length": 0 });
        res.end();
        return;
      }

      if (req.method === "DELETE" && key) {
        objects.delete(key);
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(400);
      res.end();
    } catch (error) {
      res.writeHead(500);
      res.end(error instanceof Error ? error.message : String(error));
    }
  });

  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("无法获取 fake S3 端口"));
        return;
      }
      resolvePromise({
        port: address.port,
        objects,
        close: () =>
          new Promise<void>((done, fail) =>
            server.close((error) => (error ? fail(error) : done())),
          ),
      });
    });
  });
}

function s3Env(endpoint: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    S3_ENDPOINT: endpoint,
    S3_BUCKET: "k12-test",
    S3_ACCESS_KEY: "test-key",
    S3_SECRET_KEY: "test-secret",
    S3_FORCE_PATH_STYLE: "true",
  };
}

function runScript(
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ status: number | null; stdout: string; stderr: string; signal: NodeJS.Signals | null }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`脚本超时：stdout=${stdout} stderr=${stderr}`));
    }, 15000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      resolvePromise({ status, stdout, stderr, signal });
    });
  });
}

describe("对象存储备份与恢复（R4-6 本地 S3 联调）", () => {
  let s3: FakeS3;
  let workDir: string;
  let backupDir: string;

  beforeAll(async () => {
    s3 = await startFakeS3();
    workDir = mkdtempSync(join(tmpdir(), "k12-s3-backup-"));
    backupDir = join(workDir, "snapshot");
  });

  afterAll(async () => {
    await s3?.close();
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  it("未配置 S3 时退出码为 2，避免误判备份成功", async () => {
    const result = await runScript(["--dry-run"], {
      ...process.env,
      S3_ENDPOINT: "",
      S3_BUCKET: "",
      S3_ACCESS_KEY: "",
      S3_SECRET_KEY: "",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("缺少环境变量");
  });

  it("备份后清空 bucket，再恢复可还原全部对象", async () => {
    const files = new Map<string, Buffer>([
      ["notes/a.txt", Buffer.from("hello backup\n", "utf8")],
      ["openmaic/组织/材料.json", Buffer.from(JSON.stringify({ ok: true }), "utf8")],
    ]);
    for (const [key, body] of files) {
      s3.objects.set(key, {
        body,
        etag: `"${createHash("md5").update(body).digest("hex")}"`,
        lastModified: new Date(),
      });
    }

    const env = s3Env(`http://127.0.0.1:${s3.port}`);

    const dryRun = await runScript(["--dry-run"], env);
    expect(dryRun.status, `stderr=${dryRun.stderr}`).toBe(0);
    expect(dryRun.stdout).toContain("objects=2");
    expect(existsSync(backupDir)).toBe(false);

    const backup = await runScript([`--out=${backupDir}`], env);
    expect(backup.status).toBe(0);
    expect(backup.stdout).toContain("完成：2 个对象");

    const manifest = JSON.parse(
      readFileSync(join(backupDir, "manifest.json"), "utf8"),
    ) as {
      bucket: string;
      objects: Array<{ key: string; size: number; sha256: string }>;
    };
    expect(manifest.bucket).toBe("k12-test");
    expect(manifest.objects).toHaveLength(2);
    for (const item of manifest.objects) {
      const source = files.get(item.key)!;
      expect(item.size).toBe(source.length);
      expect(item.sha256).toBe(createHash("sha256").update(source).digest("hex"));
      expect(readFileSync(resolve(backupDir, ...item.key.split("/")))).toEqual(source);
    }

    s3.objects.clear();
    expect(s3.objects.size).toBe(0);

    const restore = await runScript([`--restore=${backupDir}`], env);
    expect(restore.status).toBe(0);
    expect(restore.stdout).toContain("恢复完成：2 个对象");
    expect(s3.objects.size).toBe(2);
    for (const [key, expected] of files) {
      expect(s3.objects.get(key)?.body).toEqual(expected);
    }
  });

  it("拒绝 manifest 中越界的对象键", async () => {
    const evilDir = join(workDir, "evil");
    mkdirSync(evilDir, { recursive: true });
    writeFileSync(
      join(evilDir, "manifest.json"),
      JSON.stringify({
        bucket: "k12-test",
        objects: [{ key: "../../escape.txt", sha256: "0".repeat(64) }],
      }),
      "utf8",
    );

    const result = await runScript(
      [`--restore=${evilDir}`],
      s3Env(`http://127.0.0.1:${s3.port}`),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("对象键越界");
  });
});
