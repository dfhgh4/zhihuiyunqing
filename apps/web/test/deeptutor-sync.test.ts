import { afterEach, describe, expect, it } from "vitest";

import { AppError } from "@k12/domain";

import {
  SYNC_HEADER,
  deeptutorSyncConfigured,
  signDeeptutorSyncRequest,
  verifyDeeptutorSyncRequest,
} from "../lib/deeptutor-sync";

const saved = process.env.DEEPTUTOR_SYNC_SECRET;

afterEach(() => {
  if (saved === undefined) delete process.env.DEEPTUTOR_SYNC_SECRET;
  else process.env.DEEPTUTOR_SYNC_SECRET = saved;
});

const PATH = "/api/integrations/deeptutor/curriculum?orgId=o1";

function buildRequest(header: string, path = PATH): Request {
  return new Request(`http://localhost${path}`, {
    method: "GET",
    headers: { [SYNC_HEADER]: header },
  });
}

describe("DeepTutor 服务间同步签名", () => {
  it("未配置密钥时返回 FEATURE_DISABLED", () => {
    delete process.env.DEEPTUTOR_SYNC_SECRET;
    expect(deeptutorSyncConfigured()).toBe(false);
    expect(() => verifyDeeptutorSyncRequest(buildRequest("t=1,v1=abc"))).toThrowError(
      expect.objectContaining({ code: "FEATURE_DISABLED" }),
    );
  });

  it("正确签名在有效期内通过", () => {
    process.env.DEEPTUTOR_SYNC_SECRET = "test-sync-secret-at-least-32-chars";
    expect(deeptutorSyncConfigured()).toBe(true);
    const now = 1_700_000_000_000;
    const header = signDeeptutorSyncRequest("GET", PATH, Math.floor(now / 1000));
    expect(() => verifyDeeptutorSyncRequest(buildRequest(header), "", now)).not.toThrow();
  });

  it("过期、篡改路径、篡改签名或篡改请求体都会被拒绝", () => {
    process.env.DEEPTUTOR_SYNC_SECRET = "test-sync-secret-at-least-32-chars";
    const now = 1_700_000_000_000;
    const timestamp = Math.floor(now / 1000);

    const expired = signDeeptutorSyncRequest("GET", PATH, timestamp - 301);
    expect(() => verifyDeeptutorSyncRequest(buildRequest(expired), "", now)).toThrow(AppError);

    const valid = signDeeptutorSyncRequest("GET", PATH, timestamp);
    expect(() =>
      verifyDeeptutorSyncRequest(buildRequest(valid, "/api/other"), "", now),
    ).toThrow(AppError);

    const tamperedSignature = valid.replace(/v1=[0-9a-f]+/, `v1=${"0".repeat(64)}`);
    expect(() => verifyDeeptutorSyncRequest(buildRequest(tamperedSignature), "", now)).toThrow(
      AppError,
    );

    const signedWithBody = signDeeptutorSyncRequest("GET", PATH, timestamp, '{"a":1}');
    expect(() => verifyDeeptutorSyncRequest(buildRequest(signedWithBody), "", now)).toThrow(
      AppError,
    );
  });
});
