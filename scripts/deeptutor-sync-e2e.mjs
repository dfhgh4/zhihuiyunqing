import { createHash, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

function loadEnv() {
  if (process.env.DEEPTUTOR_SYNC_SECRET) return;
  try {
    const text = readFileSync(resolve(ROOT, ".env"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, "");
    }
  } catch {
    // .env 不存在时交给下面的显式报错
  }
}

loadEnv();

const BASE = (process.env.APP_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const SECRET = process.env.DEEPTUTOR_SYNC_SECRET?.trim();
const ORG_ID = process.env.SYNC_ORG_ID ?? "b0072bb3-de6c-47a9-a16a-16b5b04dc877";
const USER_ID = process.env.SYNC_USER_ID ?? "e232f4c3-8afd-470c-ac17-a8086d6caf4d";
const EMPTY_USER_ID = "00000000-0000-4000-8000-000000000000";
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function signature(method, path, body = "", timestamp = Math.floor(Date.now() / 1000)) {
  const digest = createHash("sha256").update(body).digest("hex");
  const payload = `${method}\n${path}\n${timestamp}\n${digest}`;
  const value = createHmac("sha256", SECRET).update(payload).digest("hex");
  return `t=${timestamp},v1=${value}`;
}

async function call(path, { signed = true } = {}) {
  const headers = signed ? { "x-deeptutor-sync-key": signature("GET", path) } : {};
  const response = await fetch(`${BASE}${path}`, { headers });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

async function main() {
  if (!SECRET) {
    console.error("缺少 DEEPTUTOR_SYNC_SECRET");
    process.exit(1);
  }

  const unsigned = await call("/api/integrations/deeptutor/curriculum", { signed: false });
  check("未签名请求被拒绝", unsigned.status === 401, `status=${unsigned.status}`);

  const curriculumPath = `/api/integrations/deeptutor/curriculum?orgId=${ORG_ID}`;
  const first = await call(curriculumPath);
  check(
    "课程/题库快照可拉取",
    first.status === 200 && typeof first.json?.snapshotVersion === "string",
    `status=${first.status} kp=${first.json?.counts?.knowledgePoints} questions=${first.json?.counts?.questions}`,
  );
  check(
    "快照包含知识点与题目",
    (first.json?.counts?.knowledgePoints ?? 0) > 0 && (first.json?.counts?.questions ?? 0) > 0,
    `kp=${first.json?.counts?.knowledgePoints} questions=${first.json?.counts?.questions} edges=${first.json?.counts?.prerequisiteEdges}`,
  );

  if (first.json?.snapshotVersion) {
    const second = await call(`${curriculumPath}&version=${first.json.snapshotVersion}`);
    check(
      "版本命中时返回 notModified",
      second.status === 200 && second.json?.notModified === true,
      `version=${first.json.snapshotVersion}`,
    );
  }

  const masteryPath = `/api/integrations/deeptutor/mastery?orgId=${ORG_ID}&userId=${USER_ID}`;
  const mastery = await call(masteryPath);
  check(
    "掌握度快照可拉取",
    mastery.status === 200 && Array.isArray(mastery.json?.mastery) && mastery.json.mastery.length > 0,
    `status=${mastery.status} rows=${mastery.json?.mastery?.length}`,
  );

  const empty = await call(
    `/api/integrations/deeptutor/mastery?orgId=${ORG_ID}&userId=${EMPTY_USER_ID}`,
  );
  check(
    "掌握度按用户隔离（空用户无数据）",
    empty.status === 200 && empty.json?.mastery?.length === 0,
    `status=${empty.status} rows=${empty.json?.mastery?.length}`,
  );

  const failed = checks.filter((item) => !item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    orgId: ORG_ID,
    userId: USER_ID,
    checks,
    summary: { total: checks.length, passed: checks.length - failed, failed },
  };
  const target = resolve(ROOT, "docs/reports/deeptutor-sync-e2e.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${target}`);
  if (failed > 0) process.exit(1);
}

await main();
