import { createServer, type Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sendOtpSms } from "../lib/sms";

let server: Server;
let base = "";
const received: Array<{
  url: string | undefined;
  authorization: string | undefined;
  body: Record<string, unknown>;
}> = [];
const originalUrl = process.env.SMS_WEBHOOK_URL;
const originalToken = process.env.SMS_WEBHOOK_TOKEN;

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      received.push({
        url: request.url,
        authorization: request.headers.authorization,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
      });
      response.statusCode = request.url === "/fail" ? 500 : 200;
      response.end("ok");
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address && typeof address === "object") {
    base = `http://127.0.0.1:${address.port}`;
  }
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  if (originalUrl === undefined) delete process.env.SMS_WEBHOOK_URL;
  else process.env.SMS_WEBHOOK_URL = originalUrl;
  if (originalToken === undefined) delete process.env.SMS_WEBHOOK_TOKEN;
  else process.env.SMS_WEBHOOK_TOKEN = originalToken;
});

describe("短信 OTP 发送器", () => {
  it("未配置 webhook 时返回未配置原因", async () => {
    delete process.env.SMS_WEBHOOK_URL;
    const result = await sendOtpSms({
      to: "13800000000",
      code: "123456",
      expiresInSeconds: 300,
    });
    expect(result).toEqual({ delivered: false, reason: "SMS_NOT_CONFIGURED" });
  });

  it("通过 webhook 投递验证码并携带令牌", async () => {
    process.env.SMS_WEBHOOK_URL = `${base}/send`;
    process.env.SMS_WEBHOOK_TOKEN = "test-token";
    const result = await sendOtpSms({
      to: "13800000000",
      code: "654321",
      expiresInSeconds: 300,
    });
    expect(result.delivered).toBe(true);

    const last = received[received.length - 1];
    expect(last?.authorization).toBe("Bearer test-token");
    expect(last?.body).toMatchObject({
      to: "13800000000",
      template: "otp_login",
      code: "654321",
      expiresInSeconds: 300,
    });
  });

  it("网关返回非 2xx 时标记失败", async () => {
    process.env.SMS_WEBHOOK_URL = `${base}/fail`;
    const result = await sendOtpSms({
      to: "13800000000",
      code: "000000",
      expiresInSeconds: 300,
    });
    expect(result).toEqual({ delivered: false, reason: "SMS_HTTP_500" });
  });
});
