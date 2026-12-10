import { describe, expect, it } from "vitest";

import { evaluateCsrf } from "../lib/csrf";
import { consumeFixedWindow, clientIpFromHeaders } from "../lib/rate-limit";
import {
  DEV_SESSION_SECRET,
  assertProductionConfig,
  otpDevCodeEnabled,
  resolveSessionSecret,
  sessionSecretProblem,
} from "../lib/runtime-config";

const strongSecret = "x7Jq2mN9pR4sT8vW1yZ3aB6cD0eF5gH2";

function productionEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "production",
    SESSION_SECRET: strongSecret,
    ...overrides,
  };
}

describe("生产会话密钥", () => {
  it("生产环境拒绝缺失、默认值和低熵密钥", () => {
    expect(() => assertProductionConfig(productionEnv({ SESSION_SECRET: undefined }))).toThrow(
      /SESSION_SECRET 未配置/,
    );
    expect(() =>
      assertProductionConfig(productionEnv({ SESSION_SECRET: DEV_SESSION_SECRET })),
    ).toThrow(/开发默认值/);
    expect(() =>
      assertProductionConfig(productionEnv({ SESSION_SECRET: "short-secret" })),
    ).toThrow(/长度不足/);
    expect(() =>
      assertProductionConfig(productionEnv({ SESSION_SECRET: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" })),
    ).toThrow(/熵过低/);
    expect(sessionSecretProblem(strongSecret)).toBeNull();
    expect(() => assertProductionConfig(productionEnv())).not.toThrow();
  });

  it("开发环境允许默认密钥，生产环境解析时直接抛错", () => {
    expect(resolveSessionSecret({ NODE_ENV: "development" })).toBe(DEV_SESSION_SECRET);
    expect(() => resolveSessionSecret(productionEnv({ SESSION_SECRET: undefined }))).toThrow(
      /SESSION_SECRET/,
    );
    expect(resolveSessionSecret(productionEnv())).toBe(strongSecret);
  });
});

describe("OTP 开发验证码", () => {
  it("生产环境必须显式确认不安全开关", () => {
    expect(() =>
      assertProductionConfig(productionEnv({ AUTH_OTP_DEV_CODE: "true" })),
    ).toThrow(/AUTH_ALLOW_INSECURE_OTP_CODE/);
    expect(() =>
      assertProductionConfig(
        productionEnv({
          AUTH_OTP_DEV_CODE: "true",
          AUTH_ALLOW_INSECURE_OTP_CODE: "true",
        }),
      ),
    ).not.toThrow();
    expect(otpDevCodeEnabled(productionEnv({ AUTH_OTP_DEV_CODE: "true" }))).toBe(false);
    expect(
      otpDevCodeEnabled(
        productionEnv({
          AUTH_OTP_DEV_CODE: "true",
          AUTH_ALLOW_INSECURE_OTP_CODE: "true",
        }),
      ),
    ).toBe(true);
    expect(otpDevCodeEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(otpDevCodeEnabled(productionEnv())).toBe(false);
  });
});

describe("Cookie 写请求同源校验", () => {
  const base = {
    method: "POST",
    hasSessionCookie: true,
    origin: "https://app.example.com",
    secFetchSite: "same-origin",
    host: "app.example.com",
    forwardedHost: null,
    allowedOrigins: [],
    strict: false,
  };

  it("安全方法或匿名请求不拦截", () => {
    expect(evaluateCsrf({ ...base, method: "GET" }).allowed).toBe(true);
    expect(evaluateCsrf({ ...base, hasSessionCookie: false }).allowed).toBe(true);
  });

  it("拒绝跨站 Fetch Metadata 与不匹配 Origin", () => {
    expect(
      evaluateCsrf({ ...base, secFetchSite: "cross-site" }),
    ).toMatchObject({ allowed: false, reason: "sec_fetch_cross_site" });
    expect(
      evaluateCsrf({ ...base, origin: "https://evil.example.com" }),
    ).toMatchObject({ allowed: false, reason: "origin_mismatch" });
  });

  it("允许同 Host、代理转发 Host 与显式白名单 Origin", () => {
    expect(evaluateCsrf(base)).toMatchObject({ allowed: true, reason: "same_host" });
    expect(
      evaluateCsrf({ ...base, host: "127.0.0.1:3000", forwardedHost: "app.example.com" }),
    ).toMatchObject({ allowed: true, reason: "same_host" });
    expect(
      evaluateCsrf({
        ...base,
        host: "10.0.0.5:3000",
        origin: "https://k12.internal",
        allowedOrigins: ["https://k12.internal"],
      }),
    ).toMatchObject({ allowed: true, reason: "allowed_origin" });
  });

  it("缺少 Origin 时默认放行非浏览器客户端，严格模式拒绝", () => {
    const missing = { ...base, origin: null, secFetchSite: null };
    expect(evaluateCsrf(missing)).toMatchObject({
      allowed: true,
      reason: "origin_header_absent",
    });
    expect(evaluateCsrf({ ...missing, strict: true })).toMatchObject({
      allowed: false,
      reason: "missing_origin",
    });
  });
});

describe("OTP IP 固定窗口限流", () => {
  it("窗口内超过上限拒绝，窗口结束后恢复", () => {
    const key = `otp:ip:test-${Date.now()}-${Math.random()}`;
    const start = 1_000_000;
    expect(consumeFixedWindow(key, 2, 1000, start)).toBe(true);
    expect(consumeFixedWindow(key, 2, 1000, start + 1)).toBe(true);
    expect(consumeFixedWindow(key, 2, 1000, start + 2)).toBe(false);
    expect(consumeFixedWindow(key, 2, 1000, start + 1001)).toBe(true);
  });
});

describe("反向代理客户端 IP 解析", () => {
  it("取 X-Forwarded-For 最后一跳，忽略客户端伪造的首跳", () => {
    const headers = new Headers({
      "x-forwarded-for": "1.2.3.4, 203.0.113.9",
    });
    expect(clientIpFromHeaders(headers)).toBe("203.0.113.9");
  });

  it("没有 X-Forwarded-For 时回退 X-Real-IP，缺失时返回 null", () => {
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "198.51.100.7" }))).toBe(
      "198.51.100.7",
    );
    expect(clientIpFromHeaders(new Headers())).toBeNull();
  });
});
