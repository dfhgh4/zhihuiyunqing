/**
 * R4-5 可观测性验收：启动本地假 Sentry，验证错误被捕获且 PII 已脱敏。
 *
 * 用法：pnpm sentry:smoke
 */
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { captureException, isObservabilityEnabled } from "../apps/web/lib/observability";

const REPORT_PATH = resolve("docs/reports/r4-observability.json");
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function run(): Promise<void> {
  delete process.env.SENTRY_DSN;
  check("未配置 DSN 时监控禁用", !isObservabilityEnabled(), "SENTRY_DSN 为空");
  check(
    "未配置 DSN 时 capture 返回 false",
    (await captureException(new Error("disabled"))) === false,
  );

  let received: { url: string; auth: string; body: string } | null = null;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      received = {
        url: request.url ?? "",
        auth: String(request.headers["x-sentry-auth"] ?? ""),
        body,
      };
      response.statusCode = 200;
      response.end("ok");
    });
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("无法获取本地监听端口");
  }

  process.env.SENTRY_DSN = `http://public-key@127.0.0.1:${address.port}/42`;
  process.env.SENTRY_ENVIRONMENT = "smoke";
  check("配置 DSN 后监控启用", isObservabilityEnabled());

  const sent = await captureException(
    new Error("sentry smoke BOOM student@test.local 13800138000"),
    {
      requestId: "smoke-request-1",
      source: "server",
      route: "/api/smoke",
      extra: {
        email: "parent@test.local",
        phone: "13900139000",
        name: "张三",
        answer: "A",
        safe: "keep-me",
      },
    },
  );
  for (let i = 0; i < 50 && !received; i += 1) {
    await new Promise((done) => setTimeout(done, 20));
  }
  server.close();

  check("capture 成功", sent === true);
  check("Sentry 收到 envelope", Boolean(received), received?.url ?? "");
  const body = received?.body ?? "";
  check("envelope 含错误消息", body.includes("sentry smoke BOOM"));
  check("envelope 含 requestId", body.includes("smoke-request-1"));
  check("邮箱已脱敏", !body.includes("student@test.local") && !body.includes("parent@test.local"));
  check("手机号已脱敏", !body.includes("13800138000") && !body.includes("13900139000"));
  check("姓名已脱敏", !body.includes("张三"));
  check("答案字段已脱敏", !body.includes('"answer":"A"'));
  check("非敏感字段保留", body.includes("keep-me"));
  check(
    "认证头包含 sentry_version",
    Boolean(received?.auth.includes("sentry_version=7")),
    received?.auth ?? "",
  );

  delete process.env.SENTRY_DSN;
  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    notes: [
      "未配置 SENTRY_DSN 时监控完全禁用，不影响应用运行。",
      "API 未处理错误经 apiHandler 上报；客户端错误经 /api/observability/client-error 上报。",
      "上报前会脱敏邮箱、手机号、姓名、答案与 token 等字段。",
    ],
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\nsentry-smoke: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
