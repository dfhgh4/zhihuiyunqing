/**
 * R1-8 错因库 ETL。
 *
 * 用法：
 *   tsx src/etl/misconceptions.ts --dry-run
 *   tsx src/etl/misconceptions.ts --apply --file=packages/db/seeds/misconceptions.sample.json
 *   tsx src/etl/misconceptions.ts --apply --verify --verified-by=1340509892@qq.com
 *
 * 行为：
 * - 读取 JSON 种子（kpId 或 subjectId + kpName 定位知识点）。
 * - 幂等写入 misconceptions：同 (kpId, label, org_id) 更新描述、规则与补救建议。
 * - 只有 --verify 且提供 --verified-by 时才置 verified，并记录 verified_by/at；
 *   未验证错因不会出现在学生诊断里。
 * - 输出 docs/reports/r1-misconceptions.json。
 *
 * 注意：样例种子只用于打通链路，不等同于教研签字；正式内容需按学科补充。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, isNull, sql } from "drizzle-orm";

import {
  normalizeMisconceptionRules,
  type MisconceptionEvidenceRule,
} from "@k12/domain";

import { db, queryClient } from "../client";
import { auditLog, knowledgePoints, misconceptions, users } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = resolve(HERE, "../../seeds/misconceptions.sample.json");
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-misconceptions-etl.json",
);
const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";

type SeedItem = {
  kpId?: string;
  subjectId?: string;
  kpName?: string;
  label: string;
  description: string;
  evidenceRules?: unknown;
  remediation?: string | null;
  source?: string;
};

type SeedFile = {
  version?: string;
  source?: string;
  items: SeedItem[];
};

type ResolvedItem = SeedItem & {
  kpId: string;
  kpName: string;
  evidenceRules: MisconceptionEvidenceRule[];
  source: string;
};

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function writeReport(report: Record<string, unknown>, reportPath: string): void {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[misconceptions] 报告：${reportPath}`);
}

async function resolveReviewer(input: string | null) {
  if (!input) return null;
  const [reviewer] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(sql`${users.id}::text = ${input} or lower(${users.email}) = lower(${input})`)
    .limit(1);
  return reviewer ?? null;
}

async function resolveItem(item: SeedItem): Promise<ResolvedItem> {
  if (!item.label || !item.description) {
    throw new Error("错因条目必须包含 label 与 description");
  }
  const rules = normalizeMisconceptionRules(item.evidenceRules);
  if (rules.length === 0) {
    throw new Error(`错因「${item.label}」没有有效 evidenceRules`);
  }

  let kp: { id: string; name: string } | undefined;
  if (item.kpId) {
    [kp] = await db
      .select({ id: knowledgePoints.id, name: knowledgePoints.name })
      .from(knowledgePoints)
      .where(eq(knowledgePoints.id, item.kpId))
      .limit(1);
  } else if (item.subjectId && item.kpName) {
    [kp] = await db
      .select({ id: knowledgePoints.id, name: knowledgePoints.name })
      .from(knowledgePoints)
      .where(
        and(
          eq(knowledgePoints.subjectId, item.subjectId),
          eq(knowledgePoints.name, item.kpName),
        ),
      )
      .limit(1);
  }

  if (!kp) {
    throw new Error(
      `找不到知识点：${item.kpId ?? `${item.subjectId ?? "?"}/${item.kpName ?? "?"}`}`,
    );
  }

  return {
    ...item,
    kpId: kp.id,
    kpName: kp.name,
    evidenceRules: rules,
    source: item.source ?? "seed_v1",
  };
}

async function main(): Promise<void> {
  const dryRun = !process.argv.includes("--apply");
  const verify = process.argv.includes("--verify");
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const filePath = resolve(argValue("file") ?? DEFAULT_FILE);
  const approvedByEmail = argValue("verified-by");

  if (verify && !approvedByEmail && !dryRun) {
    throw new Error("--verify 必须同时提供 --verified-by=<用户 UUID 或邮箱>");
  }

  const seed = JSON.parse(readFileSync(filePath, "utf8")) as SeedFile;
  if (!Array.isArray(seed.items) || seed.items.length === 0) {
    throw new Error(`种子文件没有 items：${filePath}`);
  }

  const reviewer = verify ? await resolveReviewer(approvedByEmail) : null;
  if (verify && !reviewer) {
    throw new Error(`找不到审核人用户：${approvedByEmail}`);
  }

  const resolved: ResolvedItem[] = [];
  for (const item of seed.items) {
    resolved.push(await resolveItem(item));
  }

  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    dryRun,
    verify,
    file: filePath.replace(/\\/g, "/"),
    version: seed.version ?? null,
    source: seed.source ?? "seed_v1",
    reviewer,
    total: resolved.length,
    items: resolved.map((item) => ({
      kpId: item.kpId,
      kpName: item.kpName,
      label: item.label,
      rules: item.evidenceRules.map((rule) => rule.kind),
    })),
    inserted: 0,
    updated: 0,
    verified: 0,
    auditId: null,
    notes: [
      "样例错因仅用于打通链路，不代表教研结论。",
      "只有 verified 错因参与诊断解释；错因不改变根因排序。",
    ],
  };

  if (dryRun) {
    writeReport(report, reportPath);
    return;
  }

  const result = await db.transaction(async (tx) => {
    let inserted = 0;
    let updated = 0;
    let verifiedCount = 0;

    for (const item of resolved) {
      const [existing] = await tx
        .select({ id: misconceptions.id, verified: misconceptions.verified })
        .from(misconceptions)
        .where(
          and(
            eq(misconceptions.knowledgePointId, item.kpId),
            eq(misconceptions.label, item.label),
            isNull(misconceptions.orgId),
          ),
        )
        .limit(1);

      const now = new Date().toISOString();
      if (existing) {
        await tx
          .update(misconceptions)
          .set({
            description: item.description,
            evidenceRules: item.evidenceRules,
            remediation: item.remediation ?? null,
            source: item.source,
            sourceVersion: seed.version ?? "seed_v1",
            ...(verify && reviewer
              ? {
                  verified: true,
                  verifiedBy: reviewer.id,
                  verifiedAt: now,
                }
              : {}),
            updatedAt: now,
          })
          .where(eq(misconceptions.id, existing.id));
        updated += 1;
        if (verify) verifiedCount += 1;
      } else {
        await tx.insert(misconceptions).values({
          orgId: null,
          visibility: "platform",
          knowledgePointId: item.kpId,
          label: item.label,
          description: item.description,
          evidenceRules: item.evidenceRules,
          remediation: item.remediation ?? null,
          source: item.source,
          sourceVersion: seed.version ?? "seed_v1",
          verified: Boolean(verify && reviewer),
          verifiedBy: verify && reviewer ? reviewer.id : null,
          verifiedAt: verify && reviewer ? now : null,
        });
        inserted += 1;
        if (verify) verifiedCount += 1;
      }
    }

    const [auditRow] = await tx
      .insert(auditLog)
      .values({
        orgId: INTERNAL_ORG_ID,
        actorId: reviewer?.id ?? null,
        action: verify ? "misconception.import_verified" : "misconception.import",
        targetType: "misconception",
        targetId: seed.version ?? "seed_v1",
        before: { total: resolved.length },
        after: {
          inserted,
          updated,
          verified: verifiedCount,
          reviewer: reviewer?.email ?? null,
          source: seed.source ?? "seed_v1",
        },
      })
      .returning({ id: auditLog.id });

    return {
      inserted,
      updated,
      verified: verifiedCount,
      auditId: auditRow?.id ? String(auditRow.id) : null,
    };
  });

  report.inserted = result.inserted;
  report.updated = result.updated;
  report.verified = result.verified;
  report.auditId = result.auditId;
  writeReport(report, reportPath);
  console.log(
    `[misconceptions] 完成：inserted=${result.inserted} updated=${result.updated} verified=${result.verified} auditId=${result.auditId}`,
  );
}

main()
  .catch((error) => {
    console.error("[misconceptions] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
