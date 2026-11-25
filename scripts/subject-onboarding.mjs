/**
 * R1-7 学科上线门禁证据汇总。
 *
 * 用法：
 *   node scripts/subject-onboarding.mjs --subject=physics
 *   node scripts/subject-onboarding.mjs --subject=physics --report=<path>
 *
 * 只读取已生成的报告并汇总为单科证据，不直接访问数据库：
 *   docs/reports/r1-subject-readiness.json
 *   docs/reports/r1-subject-cases-<subject>.json
 *   docs/reports/r1-subject-eval-<subject>.json
 *   docs/reports/r1-multi-subject-e2e.json
 *   docs/reports/r2-science-content-review.json
 * 输出：docs/reports/r1-subject-onboarding-<subject>.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

const SUBJECT = argValue("subject") ?? "physics";
const REPORT_PATH = resolve(
  argValue("report") ?? `docs/reports/r1-subject-onboarding-${SUBJECT}.json`,
);
const READINESS_PATH = resolve(
  argValue("readiness") ?? "docs/reports/r1-subject-readiness.json",
);
const CASES_PATH = resolve(
  argValue("cases") ?? `docs/reports/r1-subject-cases-${SUBJECT}.json`,
);
const EVAL_PATH = resolve(
  argValue("eval") ?? `docs/reports/r1-subject-eval-${SUBJECT}.json`,
);
const E2E_PATH = resolve(
  argValue("e2e") ?? "docs/reports/r1-multi-subject-e2e.json",
);
const CONTENT_PATH = resolve(
  argValue("content") ?? "docs/reports/r2-science-content-review.json",
);
const SWITCH_DISABLED_PATH = resolve(
  argValue("switch-disabled") ??
    `docs/reports/r1-subject-switch-regression-${SUBJECT}-disabled.json`,
);
const SWITCH_ENABLED_PATH = resolve(
  argValue("switch-enabled") ??
    `docs/reports/r1-subject-switch-regression-${SUBJECT}-enabled.json`,
);

function readJson(path, label) {
  if (!existsSync(path)) {
    throw new Error(`缺少${label}：${path}`);
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

function relativePath(path) {
  return relative(process.cwd(), path).replaceAll("\\", "/");
}

function main() {
  const readiness = readJson(READINESS_PATH, "学科就绪度报告");
  const cases = readJson(CASES_PATH, "诊断案例报告");
  const evalReport = readJson(EVAL_PATH, "诊断评测报告");
  const e2e = existsSync(E2E_PATH) ? readJson(E2E_PATH, "多学科 E2E 报告") : null;
  const content = existsSync(CONTENT_PATH)
    ? readJson(CONTENT_PATH, "科学内容审核报告")
    : null;
  const switchDisabled = existsSync(SWITCH_DISABLED_PATH)
    ? readJson(SWITCH_DISABLED_PATH, "关闭模式回归报告")
    : null;
  const switchEnabled = existsSync(SWITCH_ENABLED_PATH)
    ? readJson(SWITCH_ENABLED_PATH, "开启模式回归报告")
    : null;

  const readinessRow = readiness.subjects?.find(
    (row) => row.subjectId === SUBJECT,
  );
  if (!readinessRow) {
    throw new Error(`就绪度报告中没有学科 ${SUBJECT}`);
  }

  const e2eChecks = (e2e?.checks ?? []).filter((check) =>
    check.name.startsWith(`${SUBJECT} `),
  );
  const e2eFailed = e2eChecks.filter((check) => !check.ok).length;
  const contentEntries = (content?.results ?? []).filter(
    (row) => row.subjectId === SUBJECT,
  );
  const publishedContent = contentEntries.filter(
    (row) => row.status === "published",
  );
  const publishedContentCount = publishedContent.length;

  const checks = {
    questionReview: readinessRow.checks?.questionReview === true,
    prerequisites: readinessRow.checks?.prerequisites === true,
    standards: readinessRow.checks?.standards === true,
    diagnosisCases:
      Number(cases.total ?? 0) >= 20 && cases.gate?.casesPassed === true,
    diagnosisScenarios: cases.gate?.scenariosPassed === true,
    crossGradeCases: cases.gate?.crossGradePassed === true,
    diagnosisSignedOff: cases.gate?.signedOff === true,
    diagnosisEval: evalReport.passed === true,
    multiSubjectE2E: e2eChecks.length > 0 && e2eFailed === 0,
    switchDisabled403:
      switchDisabled !== null &&
      switchDisabled.failed === 0 &&
      switchDisabled.total >= 3,
    switchEnabledOK:
      switchEnabled !== null &&
      switchEnabled.failed === 0 &&
      switchEnabled.total >= 3,
  };

  const blockers = Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);

  const featureFlagName = `FEATURE_SUBJECT_${SUBJECT.toUpperCase()}`;
  const featureFlagEnabled = process.env[featureFlagName] === "true";

  const warnings = [];
  if (publishedContentCount === 0) {
    warnings.push("尚无已发布的微课/内容（R2-6）");
  }
  warnings.push(
    "外部教研签字未完成：当前数据集为内部审核人代签，不能替代外部教研机构签字。",
  );
  if (!featureFlagEnabled) {
    warnings.push(`${featureFlagName} 未开启（默认关闭）`);
  }
  if (!switchDisabled) {
    warnings.push("缺少关闭模式开关回归报告");
  }
  if (!switchEnabled) {
    warnings.push("缺少开启模式开关回归报告");
  }

  const report = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    scope: `R1-7 学科上线门禁证据（${SUBJECT}）`,
    subjectId: SUBJECT,
    ready: blockers.length === 0,
    blockers,
    warnings,
    checks,
    sourceReadiness: {
      knowledgePoints: readinessRow.knowledgePoints,
      questions: readinessRow.questions,
      prerequisites: readinessRow.prerequisites,
      standards: readinessRow.standards,
      diagnosisEval: readinessRow.diagnosisEval,
    },
    diagnosis: {
      dataset: cases.dataset,
      total: cases.total,
      scenarioCounts: cases.scenarioCounts,
      crossGradeCount: cases.crossGradeCount,
      reviewers: cases.reviewers ?? [],
      gate: cases.gate,
      gatePassed: cases.gatePassed,
      casesBlockers: cases.blockers ?? [],
      eval: {
        passed: evalReport.passed,
        metrics: evalReport.metrics,
        thresholds: evalReport.thresholds,
        blockers: evalReport.blockers ?? [],
      },
    },
    contentReview: {
      publishedCount: publishedContentCount,
      entries: publishedContent.map((row) => ({
        knowledgePointId: row.knowledgePointId,
        status: row.status,
        title: row.title,
      })),
    },
    multiSubjectE2E: {
      checks: e2eChecks.length,
      failed: e2eFailed,
    },
    switchRegression: {
      disabled: switchDisabled
        ? {
            report: relativePath(SWITCH_DISABLED_PATH),
            baseUrl: switchDisabled.baseUrl,
            total: switchDisabled.total,
            passed: switchDisabled.passed,
            failed: switchDisabled.failed,
            checks: switchDisabled.checks,
          }
        : null,
      enabled: switchEnabled
        ? {
            report: relativePath(SWITCH_ENABLED_PATH),
            baseUrl: switchEnabled.baseUrl,
            total: switchEnabled.total,
            passed: switchEnabled.passed,
            failed: switchEnabled.failed,
            checks: switchEnabled.checks,
          }
        : null,
    },
    featureFlag: {
      name: featureFlagName,
      enabled: featureFlagEnabled,
    },
    evidence: {
      readiness: relativePath(READINESS_PATH),
      cases: relativePath(CASES_PATH),
      eval: relativePath(EVAL_PATH),
      e2e: e2e ? relativePath(E2E_PATH) : null,
      content: content ? relativePath(CONTENT_PATH) : null,
      switchDisabled: switchDisabled
        ? relativePath(SWITCH_DISABLED_PATH)
        : null,
      switchEnabled: switchEnabled ? relativePath(SWITCH_ENABLED_PATH) : null,
    },
  };

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(
    `[subject-onboarding] ${SUBJECT}: ${report.ready ? "READY" : "BLOCKED"}${blockers.length > 0 ? ` (${blockers.join(", ")})` : ""}`,
  );
  console.log(`[subject-onboarding] 报告：${REPORT_PATH}`);
  if (!report.ready) {
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error("[subject-onboarding] 失败：", error);
  process.exitCode = 1;
}
