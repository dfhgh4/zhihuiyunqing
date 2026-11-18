#!/usr/bin/env node
/**
 * G0-2 教研复核进度检查
 *
 * 用法：
 *   node scripts/g0-2-review-status.mjs
 *   node scripts/g0-2-review-status.mjs --json
 *   node scripts/g0-2-review-status.mjs --file docs/reports/g0-2-review-draft.csv
 *
 * 退出码：
 *   0 完成且满足验收
 *   1 未完成或不满足验收
 *   2 文件缺失/表头不完整
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_CSV = path.join(ROOT, "docs/reports/g0-2-review.csv");
const JSON_ONLY = process.argv.includes("--json");
const fileFlag = process.argv.indexOf("--file");
const CSV_PATH =
  fileFlag >= 0 && process.argv[fileFlag + 1]
    ? path.resolve(ROOT, process.argv[fileFlag + 1])
    : DEFAULT_CSV;

const REQUIRED_COLUMNS = [
  "kind",
  "decision",
  "reason",
  "reviewer",
  "reviewed_at",
];
const DECISIONS = new Set(["pass", "fix", "reject"]);

function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function fail(message) {
  if (JSON_ONLY) {
    console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  } else {
    console.error(`G0-2 检查失败：${message}`);
  }
  process.exit(2);
}

function main() {
  if (!existsSync(CSV_PATH)) {
    fail(`未找到 ${path.relative(ROOT, CSV_PATH)}`);
  }

  const rows = parseCsv(readFileSync(CSV_PATH, "utf8"));
  if (rows.length < 2) fail("CSV 没有数据行");

  const header = rows[0].map((cell) => cell.trim());
  const indexOf = Object.fromEntries(header.map((name, index) => [name, index]));
  const missing = REQUIRED_COLUMNS.filter((name) => indexOf[name] === undefined);
  if (missing.length > 0) fail(`缺少列：${missing.join(", ")}`);

  const data = rows
    .slice(1)
    .filter((row) => (row[indexOf.kind] ?? "").trim().length > 0);

  const stats = {
    total: data.length,
    reviewed: 0,
    knowledgePoints: { total: 0, reviewed: 0, pass: 0 },
    questions: { total: 0, reviewed: 0, pass: 0 },
    invalidDecision: 0,
    missingReason: 0,
    missingSignature: 0,
    fixOrReject: 0,
    remaining: [],
  };

  for (const row of data) {
    const kind = row[indexOf.kind].trim();
    const bucket =
      kind === "knowledge_point" ? stats.knowledgePoints : stats.questions;
    bucket.total += 1;

    const decision = (row[indexOf.decision] ?? "").trim();
    if (!decision) {
      if (stats.remaining.length < 5) {
        stats.remaining.push(`${kind}:${row[indexOf.ref_id] ?? "?"}`);
      }
      continue;
    }

    stats.reviewed += 1;
    bucket.reviewed += 1;

    if (!DECISIONS.has(decision)) {
      stats.invalidDecision += 1;
    } else if (decision === "pass") {
      bucket.pass += 1;
    } else {
      stats.fixOrReject += 1;
      if (!(row[indexOf.reason] ?? "").trim()) {
        stats.missingReason += 1;
      }
    }

    if (
      !(row[indexOf.reviewer] ?? "").trim() ||
      !(row[indexOf.reviewed_at] ?? "").trim()
    ) {
      stats.missingSignature += 1;
    }
  }

  const acceptance = {
    allReviewed: stats.reviewed === stats.total && stats.total > 0,
    kpPassAtLeast18: stats.knowledgePoints.pass >= 18,
    questionPassAtLeast18: stats.questions.pass >= 18,
    noInvalidDecision: stats.invalidDecision === 0,
    reasonsComplete: stats.missingReason === 0,
    signaturesComplete: stats.missingSignature === 0,
  };
  const ok = Object.values(acceptance).every(Boolean);

  if (JSON_ONLY) {
    console.log(JSON.stringify({ ok, ...stats, acceptance }, null, 2));
  } else {
    const percent =
      stats.total === 0 ? 0 : Math.round((stats.reviewed / stats.total) * 100);
    console.log("G0-2 教研复核进度");
    console.log(`总行数: ${stats.total}`);
    console.log(`已复核: ${stats.reviewed} / ${stats.total} (${percent}%)`);
    console.log(
      `知识点: ${stats.knowledgePoints.reviewed} / ${stats.knowledgePoints.total} 已复核, pass ${stats.knowledgePoints.pass}`,
    );
    console.log(
      `题目:   ${stats.questions.reviewed} / ${stats.questions.total} 已复核, pass ${stats.questions.pass}`,
    );
    console.log(`fix/reject: ${stats.fixOrReject}, 其中缺原因 ${stats.missingReason}`);
    console.log(`缺复核人/日期: ${stats.missingSignature}`);
    console.log(`非法 decision: ${stats.invalidDecision}`);
    if (stats.remaining.length > 0) {
      console.log(`未填示例: ${stats.remaining.join(", ")}`);
    }

    const failed = Object.entries(acceptance)
      .filter(([, value]) => !value)
      .map(([key]) => key);
    console.log(`验收: ${ok ? "PASS" : `未完成（${failed.join(", ")}）`}`);
  }

  process.exitCode = ok ? 0 : 1;
}

main();
