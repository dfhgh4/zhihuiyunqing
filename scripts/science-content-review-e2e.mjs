/**
 * R2-6 物理/化学科学内容审核与发布 E2E。
 *
 * 流程：教材章节微课草稿 → 提交审核 → 审核通过 → 发布。
 * 审核人由项目负责人指定；本脚本记录技术审核链路，不替代外部教研签字。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const REPORT = resolve(
  import.meta.dirname,
  "..",
  "docs/reports/r2-science-content-review.json",
);
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function setCookieValue(headers, name) {
  const all =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie") ?? ""];
  for (const raw of all) {
    if (raw.startsWith(`${name}=`)) return raw.split(";")[0];
  }
  return null;
}

async function call(method, path, body, cookie) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

async function login(email) {
  const send = await call("POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  const verify = await fetch(`${BASE}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      channel: "email",
      subject: email,
      code: send.json?.devCode,
    }),
  });
  const cookie = setCookieValue(verify.headers, "k12_session");
  if (!cookie) throw new Error(`登录失败：${verify.status}`);
  return cookie;
}

const SUBJECTS = [
  {
    subjectId: "physics",
    subjectName: "物理",
    knowledgePointId: "qbank-physics-ph-19",
    knowledgePointName: "密度的计算",
    sectionId: "92460204-1fb8-5027-98a3-475095ec544e",
    sectionTitle: "第六章 质量与密度",
  },
  {
    subjectId: "chemistry",
    subjectName: "化学",
    knowledgePointId: "qbank-chemistry-che-08",
    knowledgePointName: "分子和原子",
    sectionId: "516718d9-db11-5ec2-ae14-80448b494940",
    sectionTitle: "课题1 分子和原子",
  },
];

async function main() {
  const stamp = Date.now();
  const cookie = await login(`science-review-${stamp}@test.local`);
  const results = [];

  for (const subject of SUBJECTS) {
    const title = `${subject.subjectName}微课：${subject.knowledgePointName} ${stamp}`;
    const generated = await call(
      "POST",
      "/api/internal/content/generate",
      {
        title,
        subjectId: subject.subjectId,
        knowledgePointId: subject.knowledgePointId,
        sectionId: subject.sectionId,
        requirement: `面向初中生，结合「${subject.sectionTitle}」教材内容讲解「${subject.knowledgePointName}」。`,
      },
      cookie,
    );
    const contentId = generated.json?.contentId;
    check(
      `${subject.subjectName}微课草稿生成`,
      generated.status === 201 && typeof contentId === "string",
      `status=${generated.status} id=${contentId ?? "—"} degraded=${generated.json?.degraded ?? "—"}`,
    );
    if (!contentId) {
      results.push({ ...subject, title, error: generated.json });
      continue;
    }

    const draft = await call("GET", `/api/content/${contentId}`, undefined, cookie);
    const draftBlocks = draft.json?.content?.versions?.[0]?.snapshot?.blocks ?? [];
    check(
      `${subject.subjectName}草稿包含分块`,
      draft.status === 200 && draftBlocks.length >= 5,
      `status=${draft.status} blocks=${draftBlocks.length}`,
    );

    const revised = await call(
      "POST",
      `/api/content/${contentId}/versions`,
      {
        title,
        description: "教研修订版：补充常见错误与课堂追问",
        blocks: [
          ...draftBlocks,
          {
            type: "text",
            text: "## 教研修订\n补充本知识点的常见错误、课堂追问与分层练习建议。",
          },
        ],
      },
      cookie,
    );
    const revisedVersions = revised.json?.content?.versions?.length ?? 0;
    check(
      `${subject.subjectName}教研修订版本`,
      revised.status === 201 && revisedVersions >= 2,
      `status=${revised.status} versions=${revisedVersions}`,
    );

    const submitted = await call(
      "POST",
      `/api/content/${contentId}/submit`,
      {},
      cookie,
    );
    const submittedStatus = submitted.json?.content?.status;
    check(
      `${subject.subjectName}提交审核`,
      submitted.status === 200 && submittedStatus === "review",
      `status=${submitted.status} contentStatus=${submittedStatus ?? "—"}`,
    );

    const reviewed = await call(
      "POST",
      `/api/content/${contentId}/review`,
      {
        decision: "approved",
        comment: `AI 预审 + 项目负责人指定审核人；${subject.subjectName}教研待外部复核`,
      },
      cookie,
    );
    const approved = (reviewed.json?.content?.reviews ?? []).some(
      (item) => item.status === "approved",
    );
    check(
      `${subject.subjectName}审核通过`,
      reviewed.status === 200 && approved,
      `status=${reviewed.status} approved=${approved}`,
    );

    const published = await call(
      "POST",
      `/api/content/${contentId}/publish`,
      {},
      cookie,
    );
    const publishedStatus = published.json?.content?.status;
    check(
      `${subject.subjectName}发布`,
      published.status === 200 && publishedStatus === "published",
      `status=${published.status} contentStatus=${publishedStatus ?? "—"}`,
    );

    const final = await call("GET", `/api/content/${contentId}`, undefined, cookie);
    check(
      `${subject.subjectName}发布状态可读`,
      final.status === 200 && final.json?.content?.status === "published",
      `status=${final.status} contentStatus=${final.json?.content?.status ?? "—"}`,
    );

    results.push({
      ...subject,
      title,
      contentId,
      degraded: generated.json?.degraded ?? null,
      generationReason: generated.json?.reason ?? null,
      blocks: draftBlocks.length,
      versions: revisedVersions,
      status: final.json?.content?.status ?? null,
    });
  }

  const passed = checks.filter((item) => item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    reviewer: "lltjyc@gitee.com",
    reviewerNote:
      "审核人由项目负责人指定；本记录验证技术审核与发布链路，不替代外部教研机构签字。",
    results,
    checks,
    summary: { total: checks.length, passed, failed: checks.length - passed },
  };
  mkdirSync(resolve(REPORT, ".."), { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT}`);
  if (passed !== checks.length) process.exit(1);
}

await main();
