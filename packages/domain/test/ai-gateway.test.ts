import { describe, expect, it, vi } from "vitest";

import {
  AIGatewayError,
  assertOpenmaicUpstreamVersion,
  buildDiagnosisExplainPrompt,
  createAIGateway,
  estimateCostMicros,
  fallbackDiagnosisExplanation,
  OPENMAIC_CONTRACT_VERSION,
  type DiagnosisExplainFacts,
} from "../src";

function completionResponse(text: string) {
  return new Response(
    JSON.stringify({
      id: "resp_1",
      model: "test-model",
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const config = {
  baseUrl: "http://ai.test/v1",
  apiKey: "sk-test",
  model: "test-model",
  timeoutMs: 100,
  maxRetries: 1,
};

describe("M1-7 AI 网关", () => {
  it("成功返回文本、token 与延迟", async () => {
    const fetchImpl = vi.fn(async () => completionResponse("这是解释")) as unknown as typeof fetch;
    const gateway = createAIGateway(config, { fetchImpl });
    const result = await gateway.complete({
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.text).toBe("这是解释");
    expect(result.promptTokens).toBe(100);
    expect(result.completionTokens).toBe(20);
    expect(result.retryCount).toBe(0);
    expect(result.providerResponseId).toBe("resp_1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("5xx 重试一次后成功", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(completionResponse("ok")) as unknown as typeof fetch;
    const gateway = createAIGateway(config, { fetchImpl });
    const result = await gateway.complete({
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.text).toBe("ok");
    expect(result.retryCount).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("4xx 不重试，直接报错", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response("bad request", { status: 400 }),
    ) as unknown as typeof fetch;
    const gateway = createAIGateway(config, { fetchImpl });
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({ code: "AI_PROVIDER_ERROR", status: 400 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("超时映射为 AI_TIMEOUT", async () => {
    const fetchImpl = (async (_url: unknown, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    const gateway = createAIGateway(
      { ...config, timeoutMs: 20, maxRetries: 0 },
      { fetchImpl },
    );
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({ code: "AI_TIMEOUT" });
  });

  it("连续失败后熔断，不再发请求", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const gateway = createAIGateway(
      { ...config, maxRetries: 0, failureThreshold: 2, cooldownMs: 60_000 },
      { fetchImpl },
    );
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "a" }] }),
    ).rejects.toBeInstanceOf(AIGatewayError);
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "b" }] }),
    ).rejects.toBeInstanceOf(AIGatewayError);
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "c" }] }),
    ).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(gateway.isCircuitOpen()).toBe(true);
  });

  it("未配置时不发请求", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const gateway = createAIGateway(
      { baseUrl: "", apiKey: "", model: "" },
      { fetchImpl },
    );
    await expect(
      gateway.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("成本按 micros 估算", () => {
    expect(
      estimateCostMicros({
        promptTokens: 1000,
        completionTokens: 500,
        promptMicrosPer1k: 10,
        completionMicrosPer1k: 20,
      }),
    ).toBe(20);
  });
});

describe("M1-7 诊断解释 Prompt", () => {
  const facts: DiagnosisExplainFacts = {
    status: "ready",
    evidenceLevel: "medium",
    targetKpName: "一元一次方程",
    rootKpName: "等式性质",
    currentCorrect: false,
    candidates: [
      {
        kpName: "等式性质",
        depth: 1,
        rankingScore: 0.8,
        needsProbe: false,
        reason: "先修掌握度低",
      },
    ],
    evidence: { total: 4, correct: 1, incorrect: 3 },
  };

  it("只包含脱敏事实并明确不得改变候选", () => {
    const prompt = buildDiagnosisExplainPrompt(facts);
    expect(prompt.system).toContain("不能改变结论");
    expect(prompt.user).toContain("一元一次方程");
    expect(prompt.user).toContain("等式性质");
    expect(prompt.user).toContain("不得改变");
    expect(prompt.user).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
  });

  it("模板解释始终非空", () => {
    expect(fallbackDiagnosisExplanation(facts).length).toBeGreaterThan(0);
    expect(
      fallbackDiagnosisExplanation({
        ...facts,
        status: "insufficient_evidence",
        rootKpName: null,
      }),
    ).toContain("证据不足");
  });
});

describe("OpenMAIC 启动版本校验", () => {
  it("未配置时跳过", () => {
    expect(assertOpenmaicUpstreamVersion({})).toEqual({ checked: false });
  });

  it("与契约版本一致时通过", () => {
    expect(
      assertOpenmaicUpstreamVersion({
        OPENMAIC_UPSTREAM_VERSION: OPENMAIC_CONTRACT_VERSION,
      }),
    ).toEqual({ checked: true });
  });

  it("不一致时拒绝启动", () => {
    expect(() =>
      assertOpenmaicUpstreamVersion({
        OPENMAIC_UPSTREAM_VERSION: "2025-01-01",
      }),
    ).toThrow(/不一致/);
  });
});
