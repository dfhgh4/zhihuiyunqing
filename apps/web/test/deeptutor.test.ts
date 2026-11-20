import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDeeptutorTicket,
  deeptutorConfigured,
  deeptutorSsoUrl,
} from "../lib/deeptutor";

const KEYS = [
  "DEEPTUTOR_API_URL",
  "DEEPTUTOR_WEB_URL",
  "DEEPTUTOR_SSO_SECRET",
  "DEEPTUTOR_SSO_TTL_SECONDS",
] as const;

const saved: Record<string, string | undefined> = {};
for (const key of KEYS) saved[key] = process.env[key];

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function configure(): void {
  process.env.DEEPTUTOR_API_URL = "http://127.0.0.1:8010";
  process.env.DEEPTUTOR_WEB_URL = "http://127.0.0.1:3020";
  process.env.DEEPTUTOR_SSO_SECRET = "test-secret-at-least-32-characters";
  process.env.DEEPTUTOR_SSO_TTL_SECONDS = "90";
}

describe("DeepTutor SSO 票据", () => {
  it("未配置时不可用", () => {
    delete process.env.DEEPTUTOR_SSO_SECRET;
    delete process.env.DEEPTUTOR_API_URL;
    delete process.env.DEEPTUTOR_WEB_URL;
    expect(deeptutorConfigured()).toBe(false);
    expect(
      createDeeptutorTicket({
        userId: "u1",
        orgId: "o1",
        email: "a@test.local",
        name: "A",
      }),
    ).toBeNull();
    expect(deeptutorSsoUrl("ticket")).toBeNull();
  });

  it("签发票据并可校验签名与声明", () => {
    configure();
    expect(deeptutorConfigured()).toBe(true);
    const created = createDeeptutorTicket({
      userId: "u1",
      orgId: "o1",
      email: "a@test.local",
      name: "A",
      orgType: "personal",
    });
    expect(created).not.toBeNull();
    const [header, payload, signature] = created!.ticket.split(".");
    expect(header && payload && signature).toBeTruthy();

    const expected = createHmac("sha256", process.env.DEEPTUTOR_SSO_SECRET!)
      .update(`${header}.${payload}`)
      .digest("base64url");
    expect(signature).toBe(expected);

    const claims = JSON.parse(
      Buffer.from(payload!, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(claims.iss).toBe("k12");
    expect(claims.aud).toBe("deeptutor");
    expect(claims.sub).toBe("u1");
    expect(claims.orgId).toBe("o1");
    expect(claims.orgType).toBe("personal");
    expect(claims.email).toBe("a@test.local");
    expect(Number(claims.exp) - Number(claims.iat)).toBe(90);
    expect(typeof claims.jti).toBe("string");
  });

  it("SSO URL 携带票据与回跳地址", () => {
    configure();
    const url = deeptutorSsoUrl("abc.def.ghi");
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe("http://127.0.0.1:8010");
    expect(parsed.pathname).toBe("/api/auth/sso");
    expect(parsed.searchParams.get("ticket")).toBe("abc.def.ghi");
    expect(parsed.searchParams.get("redirect")).toBe("http://127.0.0.1:3020");
  });
});
