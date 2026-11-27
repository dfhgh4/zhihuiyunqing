import { mkdir, writeFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(context, tag) {
  const email = `content-${tag}-${Date.now()}@test.local`;
  const send = await context.request.post(`${BASE}/api/auth/otp/send`, {
    data: { channel: "email", subject: email },
  });
  const sendJson = await send.json();
  const verify = await context.request.post(`${BASE}/api/auth/otp/verify`, {
    data: { channel: "email", subject: email, code: sendJson.devCode },
  });
  if (!verify.ok()) {
    throw new Error(`login failed: ${verify.status()} ${await verify.text()}`);
  }
}

async function request(context, method, path, data) {
  const response = await context.request.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json" },
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

function snapshotText(version) {
  const blocks = version?.snapshot?.blocks;
  if (!Array.isArray(blocks)) return "";
  return blocks.map((block) => (block.type === "text" ? block.text : "")).join("\n");
}

async function run(browser) {
  const contextA = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  await login(contextA, "a");

  const empty = await request(contextA, "GET", "/api/content");
  check(
    "新工作区内容列表为空",
    empty.status === 200 && empty.json?.items?.length === 0,
    `status=${empty.status}`,
  );

  const title = `E2E 微课 ${Date.now()}`;
  const created = await request(contextA, "POST", "/api/content", {
    title,
    type: "micro_lesson",
    description: "E2E 版本不可变验证",
    source: "openmaic",
    license: "openmaic@contract-1",
    blocks: [{ type: "text", text: "v1 正文" }],
  });
  const content = created.json?.content;
  check(
    "创建草稿 v1",
    created.status === 201 &&
      content?.status === "draft" &&
      content?.version === 1 &&
      content?.versions?.length === 1,
    `status=${created.status}`,
  );
  check(
    "来源与许可字段落库",
    content?.source === "openmaic" && content?.license === "openmaic@contract-1",
    `source=${content?.source} license=${content?.license}`,
  );
  if (!content?.id) throw new Error("create content failed");
  check("微课创建时生成 lesson", Boolean(content?.lessonId), content?.lessonId ?? "missing");

  const v1 = content.versions[0];
  const earlyPublish = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/publish`,
  );
  check("未审核发布被拒绝", earlyPublish.status === 409, `status=${earlyPublish.status}`);

  const submitted = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/submit`,
  );
  check(
    "提交审核进入 review",
    submitted.status === 200 && submitted.json?.content?.status === "review",
    `status=${submitted.status}`,
  );
  check(
    "生成待审核记录",
    submitted.json?.content?.reviews?.some((review) => review.status === "pending"),
  );

  const queue = await request(contextA, "GET", "/api/content?status=review");
  check(
    "审核队列只返回待审核内容",
    queue.status === 200 &&
      queue.json?.items?.length === 1 &&
      queue.json.items[0].id === content.id,
    `status=${queue.status} count=${queue.json?.items?.length}`,
  );
  const invalidFilter = await request(
    contextA,
    "GET",
    "/api/content?status=not-a-status",
  );
  check(
    "非法状态筛选返回 400",
    invalidFilter.status === 400,
    `status=${invalidFilter.status}`,
  );

  const approved = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/review`,
    { decision: "approved", comment: "E2E 审核通过" },
  );
  check(
    "审核通过",
    approved.status === 200 &&
      approved.json?.content?.reviews?.some(
        (review) =>
          review.status === "approved" &&
          review.contentVersionId === v1.id,
      ),
    `status=${approved.status}`,
  );

  const published = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/publish`,
  );
  check(
    "发布 v1",
    published.status === 200 &&
      published.json?.content?.status === "published" &&
      published.json?.content?.publishedVersionId === v1.id,
    `status=${published.status}`,
  );

  const version2 = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/versions`,
    { blocks: [{ type: "text", text: "v2 正文" }] },
  );
  const v2Content = version2.json?.content;
  check(
    "修改生成 v2 并退回草稿",
    version2.status === 201 &&
      v2Content?.version === 2 &&
      v2Content?.status === "draft" &&
      v2Content?.publishedVersionId === v1.id,
    `status=${version2.status}`,
  );
  check(
    "新版本不改变 lesson 绑定",
    v2Content?.lessonId === content.lessonId,
    `${v2Content?.lessonId} vs ${content.lessonId}`,
  );

  const detailAfterV2 = await request(
    contextA,
    "GET",
    `/api/content/${content.id}`,
  );
  const versions = detailAfterV2.json?.content?.versions ?? [];
  const storedV1 = versions.find((version) => version.version === 1);
  const storedV2 = versions.find((version) => version.version === 2);
  check(
    "v1 快照保持不可变",
    snapshotText(storedV1) === "v1 正文" &&
      storedV1?.contentHash === v1.contentHash,
  );
  check("v2 快照写入新内容", snapshotText(storedV2) === "v2 正文");
  check(
    "已发布版本仍指向 v1",
    detailAfterV2.json?.content?.publishedVersionId === v1.id,
  );

  const publishWithoutReview = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/publish`,
  );
  check(
    "v2 未审核不能发布",
    publishWithoutReview.status === 409,
    `status=${publishWithoutReview.status}`,
  );

  await request(contextA, "POST", `/api/content/${content.id}/submit`);
  await request(contextA, "POST", `/api/content/${content.id}/review`, {
    decision: "approved",
    comment: "v2 审核通过",
  });
  const publishedV2 = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/publish`,
  );
  check(
    "审核后发布 v2",
    publishedV2.status === 200 &&
      publishedV2.json?.content?.publishedVersionId === storedV2?.id,
    `status=${publishedV2.status}`,
  );

  const invalidReview = await request(
    contextA,
    "POST",
    `/api/content/${content.id}/review`,
    { decision: "not-a-decision" },
  );
  check("非法审核决策返回 400", invalidReview.status === 400, `status=${invalidReview.status}`);

  const page = await contextA.newPage();
  await page.goto(`${BASE}/internal/content`, { waitUntil: "networkidle" });
  await page.waitForSelector(".content-list-item", { timeout: 20000 });
  await page.getByText(title).first().waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "待审核", exact: true }).waitFor({
    timeout: 20000,
  });
  check("审核队列筛选入口可见", true);
  await page.screenshot({ path: `${OUT}/content-admin.png`, fullPage: true });

  const a11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = a11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "内容管理页无障碍（0 serious）",
    serious.length === 0,
    serious.map((violation) => violation.id).join(","),
  );

  await page.goto(`${BASE}/internal/content/${content.id}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "下架" }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "下架" }).click();
  await page.getByText("已下架").first().waitFor({ timeout: 20000 });
  const archived = await request(contextA, "GET", `/api/content/${content.id}`);
  check(
    "下架后状态 archived",
    archived.json?.content?.status === "archived" &&
      archived.json?.content?.versions?.length === 2,
  );

  const contextB = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
  });
  await login(contextB, "b");
  const crossList = await request(contextB, "GET", "/api/content");
  check(
    "跨用户内容列表为空",
    crossList.status === 200 && crossList.json?.items?.length === 0,
    `status=${crossList.status}`,
  );
  const crossDetail = await request(
    contextB,
    "GET",
    `/api/content/${content.id}`,
  );
  check("跨用户读取内容返回 404", crossDetail.status === 404, `status=${crossDetail.status}`);
  await contextB.close();

  await contextA.close();
  return { contentId: content.id };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let result = {};
  try {
    result = await run(browser);
  } finally {
    await browser.close();
  }

  const failed = checks.filter((item) => !item.ok);
  await writeFile(
    `${OUT}/content-e2e.json`,
    `${JSON.stringify({ ...result, checks }, null, 2)}\n`,
    "utf8",
  );
  console.log(JSON.stringify({ failed: failed.length, checks: checks.length }, null, 2));
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
