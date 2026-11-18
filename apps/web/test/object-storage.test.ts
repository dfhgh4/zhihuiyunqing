import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { archiveOpenmaicMaterial } from "../lib/openmaic-archive";
import {
  objectStorageSettings,
  putObject,
  sanitizeObjectKeyPart,
} from "../lib/object-storage";

const s3 = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send(command: unknown, options: unknown) {
      return s3.send(command, options);
    }
  },
  PutObjectCommand: class {
    readonly input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
}));

const S3_KEYS = [
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_BUCKET",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_FORCE_PATH_STYLE",
] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(S3_KEYS.map((key) => [key, process.env[key]]));
  for (const key of S3_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of S3_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("OpenMAIC 对象存储转存", () => {
  it("未配置 S3 时视为未启用", () => {
    expect(objectStorageSettings()).toBeNull();
  });

  it("配置完整时解析 MinIO 设置", () => {
    process.env.S3_ENDPOINT = "http://127.0.0.1:9000";
    process.env.S3_BUCKET = "k12-test";
    process.env.S3_ACCESS_KEY = "minio";
    process.env.S3_SECRET_KEY = "secret";
    expect(objectStorageSettings()).toMatchObject({
      endpoint: "http://127.0.0.1:9000",
      region: "us-east-1",
      bucket: "k12-test",
      forcePathStyle: true,
    });
  });

  it("未配置时 putObject 返回 stored=false，不抛错", async () => {
    await expect(
      putObject({ key: "a/b.json", body: new Uint8Array([1]), contentType: "application/json" }),
    ).resolves.toEqual({ stored: false });
  });

  it("配置完整时写入 S3 并带上内容类型", async () => {
    process.env.S3_ENDPOINT = "http://127.0.0.1:9000";
    process.env.S3_BUCKET = "k12-test";
    process.env.S3_ACCESS_KEY = "minio";
    process.env.S3_SECRET_KEY = "secret";
    s3.send.mockResolvedValueOnce({});
    await expect(
      putObject({
        key: "openmaic/m.json",
        body: new Uint8Array([1, 2]),
        contentType: "application/json",
      }),
    ).resolves.toEqual({ stored: true });
    const [command, options] = s3.send.mock.calls[0]!;
    expect((command as { input: Record<string, unknown> }).input).toMatchObject({
      Bucket: "k12-test",
      Key: "openmaic/m.json",
      ContentType: "application/json",
      ContentLength: 2,
    });
    expect(options).toHaveProperty("abortSignal");
  });

  it("未配置时素材转存标记 not_configured，不阻塞上传", async () => {
    const outcome = await archiveOpenmaicMaterial({
      orgId: "11111111-1111-1111-1111-111111111111",
      materialId: "mat_1",
      filename: "勾股定理.pdf",
      mime: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(outcome.status).toBe("not_configured");
    expect(outcome.key).toContain("openmaic/");
    expect(outcome.key).toContain("mat_1");
  });

  it("对象键只保留安全字符", () => {
    expect(sanitizeObjectKeyPart("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(sanitizeObjectKeyPart("")).toBe("item");
  });
});
