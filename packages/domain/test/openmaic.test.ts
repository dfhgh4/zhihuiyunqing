import { describe, expect, it } from "vitest";

import {
  OPENMAIC_CONTRACT_VERSION,
  OpenmaicContractError,
  assertContractVersion,
  assertOwnerBinding,
  classifyRunSnapshot,
  decideRunRetry,
  isAllowedOpenmaicSecretRef,
  nextPollDelayMs,
  resolveSameOriginPollUrl,
  validateOwnerBinding,
} from "../src/openmaic";

const binding = {
  orgId: "11111111-1111-1111-1111-111111111111",
  ownerKey: "owner-a",
  upstreamBaseUrl: "https://openmaic.example.com",
  upstreamVersion: OPENMAIC_CONTRACT_VERSION,
  authMode: "host_credential" as const,
  status: "active" as const,
};

describe("OpenMAIC 状态映射", () => {
  it("queued/running 保持 pending", () => {
    expect(classifyRunSnapshot({ status: "queued" })).toEqual({ state: "pending" });
    expect(classifyRunSnapshot({ status: "running" })).toEqual({ state: "pending" });
  });

  it("成功且无 warning 返回 succeeded", () => {
    expect(
      classifyRunSnapshot({
        status: "succeeded",
        result: { classroomId: "cls_1", url: "https://cdn.example.com/c.html", scenesCount: 6 },
      }),
    ).toEqual({
      state: "succeeded",
      classroomId: "cls_1",
      url: "https://cdn.example.com/c.html",
      scenesCount: 6,
      warning: null,
    });
  });

  it("warning 不当成功，单独标记并保留原文", () => {
    const result = classifyRunSnapshot({
      status: "succeeded",
      result: { classroomId: "cls_2", warning: "部分场景未生成" },
    });
    expect(result.state).toBe("succeeded_with_warning");
    if (result.state === "succeeded_with_warning") {
      expect(result.warning).toBe("部分场景未生成");
    }
  });

  it("缺 classroomId 视为失败，不伪造成功", () => {
    expect(
      classifyRunSnapshot({ status: "succeeded", result: { url: "https://x.test" } }),
    ).toEqual({ state: "failed", retryable: false, reason: "missing_classroom_id" });
  });

  it("未知状态保守失败", () => {
    expect(classifyRunSnapshot({ status: "partial" })).toEqual({
      state: "failed",
      retryable: false,
      reason: "unknown_status",
    });
  });

  it("上游 failed 只在 retryable=true 时允许重试", () => {
    expect(classifyRunSnapshot({ status: "failed", retryable: true })).toEqual({
      state: "failed",
      retryable: true,
      reason: "upstream_failed",
    });
    expect(classifyRunSnapshot({ status: "failed" })).toEqual({
      state: "failed",
      retryable: false,
      reason: "upstream_failed",
    });
  });
});

describe("OpenMAIC owner 与契约", () => {
  it("显式绑定匹配时通过", () => {
    expect(
      validateOwnerBinding(binding, {
        orgId: binding.orgId,
        contractVersion: OPENMAIC_CONTRACT_VERSION,
      }),
    ).toEqual({ ok: true });
  });

  it("org、owner、版本、状态任一项不匹配都拒绝", () => {
    const result = validateOwnerBinding(
      { ...binding, orgId: "22222222-2222-2222-2222-222222222222", ownerKey: "", status: "disabled", upstreamVersion: "old" },
      { orgId: binding.orgId, contractVersion: OPENMAIC_CONTRACT_VERSION },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual(
        expect.arrayContaining(["org_mismatch", "disabled", "missing_owner_key", "version_mismatch"]),
      );
    }
  });

  it("非本机 http 地址被拒绝", () => {
    const result = validateOwnerBinding(
      { ...binding, upstreamBaseUrl: "http://openmaic.example.com" },
      { orgId: binding.orgId, contractVersion: OPENMAIC_CONTRACT_VERSION },
    );
    expect(result.ok).toBe(false);
  });

  it("本地 http 地址允许", () => {
    expect(
      validateOwnerBinding(
        { ...binding, upstreamBaseUrl: "http://localhost:3001" },
        { orgId: binding.orgId, contractVersion: OPENMAIC_CONTRACT_VERSION },
      ),
    ).toEqual({ ok: true });
  });

  it("assertOwnerBinding 失败时抛出契约错误", () => {
    expect(() =>
      assertOwnerBinding(
        { ...binding, orgId: "22222222-2222-2222-2222-222222222222" },
        { orgId: binding.orgId, contractVersion: OPENMAIC_CONTRACT_VERSION },
      ),
    ).toThrow(OpenmaicContractError);
  });

  it("契约版本不一致直接拒绝", () => {
    expect(() => assertContractVersion("2020-01-01")).toThrow(OpenmaicContractError);
    expect(() => assertContractVersion(OPENMAIC_CONTRACT_VERSION)).not.toThrow();
  });
});

describe("OpenMAIC 轮询与重试", () => {
  it("指数退避上限 30 秒", () => {
    expect(nextPollDelayMs(1)).toBe(1000);
    expect(nextPollDelayMs(2)).toBe(2000);
    expect(nextPollDelayMs(4)).toBe(8000);
    expect(nextPollDelayMs(20)).toBe(30_000);
  });

  it("非法 attempt 按第一次处理", () => {
    expect(nextPollDelayMs(Number.NaN)).toBe(1000);
    expect(nextPollDelayMs(-3)).toBe(1000);
  });

  it("不可重试或超过上限时不重试", () => {
    expect(decideRunRetry({ retryable: false, attempts: 0, maxAttempts: 3 })).toEqual({
      retry: false,
      reason: "not_retryable",
    });
    expect(decideRunRetry({ retryable: true, attempts: 3, maxAttempts: 3 })).toEqual({
      retry: false,
      reason: "max_attempts_reached",
    });
    expect(decideRunRetry({ retryable: true, attempts: 1, maxAttempts: 3 })).toEqual({
      retry: true,
      reason: "upstream_retry",
    });
  });
});

describe("OpenMAIC 密钥与轮询安全", () => {
  it("只允许 OPENMAIC_ 前缀的密钥引用", () => {
    expect(isAllowedOpenmaicSecretRef("OPENMAIC_API_KEY")).toBe(true);
    expect(isAllowedOpenmaicSecretRef("SESSION_SECRET")).toBe(false);
    expect(isAllowedOpenmaicSecretRef("DATABASE_URL")).toBe(false);
  });

  it("显式白名单可以进一步收敛", () => {
    expect(
      isAllowedOpenmaicSecretRef("OPENMAIC_API_KEY", "OPENMAIC_OTHER"),
    ).toBe(false);
    expect(
      isAllowedOpenmaicSecretRef("OPENMAIC_API_KEY", "OPENMAIC_API_KEY"),
    ).toBe(true);
  });

  it("pollUrl 必须与上游同源", () => {
    expect(
      resolveSameOriginPollUrl(
        "https://openmaic.example.com",
        "/api/generation-runs/1",
      ),
    ).toBe("https://openmaic.example.com/api/generation-runs/1");
    expect(() =>
      resolveSameOriginPollUrl(
        "https://openmaic.example.com",
        "https://evil.example.net/steal",
      ),
    ).toThrow(OpenmaicContractError);
  });
});
