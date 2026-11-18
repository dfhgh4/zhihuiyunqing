import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const JOB_ID = process.env.OPENMAIC_JOB_ID;
const ORG_ID = process.env.OPENMAIC_JOB_ORG_ID;
const EMAIL = process.env.OPENMAIC_JOB_EMAIL;
const REPORT = "docs/reports/m3-3-real-openmaic.json";

if (!JOB_ID || !ORG_ID || !EMAIL) {
  throw new Error("缺少 OPENMAIC_JOB_ID / OPENMAIC_JOB_ORG_ID / OPENMAIC_JOB_EMAIL");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(context, method, path, data) {
  const response = await context.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json" },
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

async function loginEmail(context, email) {
  const send = await call(context, "POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json?.devCode,
  });
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function pollUntilTerminal(context, maxSeconds) {
  let last = null;
  let lastKey = "";
  const deadline = Date.now() + maxSeconds * 1000;
  while (Date.now() < deadline) {
    last = await call(context, "GET", `/api/openmaic/generations/${JOB_ID}`);
    const generation = last.json?.generation;
    const key = `${generation?.status}/${generation?.state}`;
    if (key !== lastKey) {
      console.log(
        `${new Date().toISOString()} status=${generation?.status} state=${generation?.state} attempts=${generation?.attempts} content=${generation?.contentId ?? "—"}`,
      );
      lastKey = key;
    }
    if (generation?.status === "succeeded" || generation?.status === "failed") {
      return last;
    }
    await sleep(5000);
  }
  return last;
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  await loginEmail(admin, EMAIL);
  const switched = await call(admin, "POST", "/api/workspaces/switch", {
    orgId: ORG_ID,
  });
  if (switched.status !== 200) {
    throw new Error(`切换工作区失败：${switched.status}`);
  }

  let last = await call(admin, "GET", `/api/openmaic/generations/${JOB_ID}`);
  for (let round = 0; round < 4; round += 1) {
    const generation = last?.json?.generation;
    if (generation?.status === "succeeded") break;
    if (generation?.status !== "failed" || !generation?.retryable) break;

    const retried = await call(
      admin,
      "POST",
      `/api/openmaic/generations/${JOB_ID}/retry`,
    );
    console.log(
      `${new Date().toISOString()} retry round=${round + 1} status=${retried.status} attempts=${retried.json?.generation?.attempts}`,
    );
    if (retried.status !== 200) {
      last = retried;
      break;
    }
    last = await pollUntilTerminal(admin, 600);
  }

  const generation = last?.json?.generation ?? null;
  let content = null;
  if (generation?.contentId) {
    content = await call(admin, "GET", `/api/content/${generation.contentId}`);
  }

  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: "retry",
        jobId: JOB_ID,
        orgId: ORG_ID,
        generation,
        content: content?.json ?? null,
        completed:
          generation?.status === "succeeded" &&
          content?.status === 200 &&
          content?.json?.content?.source === "openmaic",
      },
      null,
      2,
    )}\n`,
  );

  await admin.dispose();
  console.log(`report: ${REPORT}`);
  if (
    generation?.status !== "succeeded" ||
    content?.status !== 200 ||
    content?.json?.content?.source !== "openmaic"
  ) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
