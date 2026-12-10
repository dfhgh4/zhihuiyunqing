/**
 * 试卷导入最小 E2E：登录 → 创建导入 → 上传切题图 → 保存区域 → 跨机构隔离 → 识别开关。
 *
 * 前置：
 *   - 本地 dev server 运行在 BASE_URL
 *   - .env 设置 FEATURE_PAPER_INGESTION=true
 *   - AUTH_OTP_DEV_CODE=true（测试登录需要 devCode）
 */
import { mkdir, writeFile } from "node:fs/promises";

import { PDFDocument, StandardFonts } from "pdf-lib";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(context, tag) {
  const email = `paper-${tag}-${Date.now()}@test.local`;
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
  return email;
}

async function makePdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("1. Solve x + 2 = 5.", { x: 60, y: 760, size: 14, font });
  page.drawText("2. Solve 2x - 3 = 7.", { x: 60, y: 720, size: 14, font });
  return Buffer.from(await doc.save());
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0ZkAAAAASUVORK5CYII=",
  "base64",
);

async function run() {
  const browser = await chromium.launch({ headless: true });
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const contextB = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  try {
    await login(contextA, "a");
    await login(contextB, "b");

    const list = await contextA.request.get(`${BASE}/api/paper-imports`);
    check("试卷列表可访问", list.status() === 200, `status=${list.status()}`);

    const pdf = await makePdf();
    const created = await contextA.request.post(`${BASE}/api/paper-imports`, {
      multipart: {
        title: `E2E 试卷 ${Date.now()}`,
        subjectId: "math",
        grade: "7",
        targetVisibility: "org",
        file: { name: "paper.pdf", mimeType: "application/pdf", buffer: pdf },
      },
    });
    const createdJson = await created.json().catch(() => ({}));
    check(
      "创建试卷导入",
      created.status() === 201 && Boolean(createdJson.id),
      `status=${created.status()} id=${createdJson.id ?? "missing"}`,
    );
    if (!createdJson.id) return;
    const importId = createdJson.id;

    const cropForm = {
      multipart: {
        kind: "crop",
        file: { name: "crop.png", mimeType: "image/png", buffer: PNG_1X1 },
      },
    };
    const crop = await contextA.request.post(
      `${BASE}/api/paper-imports/${importId}/assets`,
      cropForm,
    );
    const cropJson = await crop.json().catch(() => ({}));
    check(
      "上传切题图",
      crop.status() === 201 && Boolean(cropJson.assetId),
      `status=${crop.status()}`,
    );
    if (!cropJson.assetId) return;

    const regions = await contextA.request.put(
      `${BASE}/api/paper-imports/${importId}/regions`,
      {
        data: {
          regions: [
            {
              pageStart: 1,
              pageEnd: 1,
              rects: [{ page: 1, x: 0.1, y: 0.1, w: 0.8, h: 0.2 }],
              cropAssetId: cropJson.assetId,
              sortOrder: 0,
            },
          ],
        },
      },
    );
    const regionsJson = await regions.json().catch(() => ({}));
    check(
      "保存切题区域",
      regions.status() === 200 && regionsJson.regions?.length === 1,
      `status=${regions.status()} regions=${regionsJson.regions?.length ?? 0}`,
    );

    const detail = await contextA.request.get(`${BASE}/api/paper-imports/${importId}`);
    const detailJson = await detail.json().catch(() => ({}));
    check(
      "切题图返回可读地址",
      detail.status() === 200 && Boolean(detailJson.regions?.[0]?.cropUrl),
      `status=${detail.status()}`,
    );

    const crossOrg = await contextB.request.get(`${BASE}/api/paper-imports/${importId}`);
    check("跨机构读取被拒绝", crossOrg.status() === 404, `status=${crossOrg.status()}`);

    const recognize = await contextA.request.post(
      `${BASE}/api/paper-imports/${importId}/recognize`,
      { data: {} },
    );
    check(
      "未配置视觉模型时识别返回 503 或已入队",
      recognize.status() === 503 || recognize.status() === 202,
      `status=${recognize.status()}`,
    );

    const file = await contextA.request.get(`${BASE}/api/paper-imports/${importId}/file`);
    check(
      "原始文件代理可下载",
      file.status() === 200 && (await file.body()).length > 100,
      `status=${file.status()}`,
    );
  } finally {
    await contextA.close();
    await contextB.close();
    await browser.close();
  }

  const failed = checks.filter((item) => !item.ok);
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    "docs/reports/paper-import-e2e.json",
    `${JSON.stringify(
      { passed: checks.length - failed.length, total: checks.length, checks },
      null,
      2,
    )}\n`,
    "utf8",
  );
  if (failed.length > 0) {
    console.error(`paper-import e2e failed: ${failed.length}/${checks.length}`);
    process.exitCode = 1;
  } else {
    console.log(`paper-import e2e passed: ${checks.length}/${checks.length}`);
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
