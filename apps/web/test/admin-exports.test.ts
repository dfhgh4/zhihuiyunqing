import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aiRuns,
  assignments,
  auditLog,
  classMembers,
  classes,
  db,
  memberships,
  orgs,
  users,
  withTenant,
} from "@k12/db";

import {
  buildExportFile,
  getExportOverview,
  listExportHistory,
  recordExport,
} from "../lib/export-service";

const orgId = randomUUID();
const ownerId = randomUUID();
const teacherId = randomUUID();
const studentId = randomUUID();
const classId = randomUUID();
const assignmentId = randomUUID();
const aiRunId = randomUUID();
const suffix = randomUUID().slice(0, 8);

const ownerCtx = { orgId, userId: ownerId, role: "owner" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `导出测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: ownerId, name: "导出所有者", email: `export-owner-${suffix}@test.local` },
    { id: teacherId, name: "导出教师", email: `export-teacher-${suffix}@test.local` },
    { id: studentId, name: "导出学生", email: `export-student-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: ownerId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: studentId, role: "student", status: "active" },
  ]);
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: `导出七（1）班-${suffix}`,
    grade: 7,
    subjectId: "math",
    status: "active",
  });
  await db.insert(classMembers).values({
    classId,
    userId: studentId,
    role: "student",
  });
  await db.insert(assignments).values({
    id: assignmentId,
    orgId,
    classId,
    title: `导出作业-${suffix}`,
    status: "published",
    createdBy: ownerId,
  });
  await db.insert(aiRuns).values({
    id: aiRunId,
    orgId,
    userId: ownerId,
    task: "diagnosis_explain",
    model: "deepseek-chat",
    provider: "deepseek",
    status: "success",
    promptTokens: 100,
    completionTokens: 50,
    costMicros: 1500,
    latencyMs: 800,
  });
});

afterAll(async () => {
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId));
  await db.delete(aiRuns).where(eq(aiRuns.id, aiRunId));
  await db.delete(assignments).where(eq(assignments.id, assignmentId));
  await db.delete(classMembers).where(eq(classMembers.classId, classId));
  await db.delete(classes).where(eq(classes.id, classId));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db
    .delete(users)
    .where(inArray(users.id, [ownerId, teacherId, studentId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("机构数据导出", () => {
  it("概览汇总班级、成员与 AI 用量", async () => {
    const overview = await withTenant(ownerCtx, (tx) =>
      getExportOverview(tx, ownerCtx),
    );
    expect(overview.org).toMatchObject({
      classes: 1,
      students: 1,
      attempts: 0,
      aiCostMicros: 1500,
    });
    expect(overview.members).toEqual({ total: 3, active: 3, disabled: 0 });
    expect(overview.aiUsage).toEqual({ runs: 1, costMicros: 1500 });
    expect(overview.history).toEqual([]);
  });

  it("机构报表 CSV 包含班级明细", async () => {
    const file = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "org", "csv"),
    );
    expect(file.filename).toMatch(/^org-report-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(file.rows).toBe(1);
    expect(file.body.startsWith("\uFEFF")).toBe(true);
    expect(file.body).toContain(`导出七（1）班-${suffix}`);
    expect(file.body).toContain("班级,年级,学生数,作业数,作答数,正确数,正确率");
  });

  it("机构报表 JSON 返回总数与班级行", async () => {
    const file = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "org", "json"),
    );
    const payload = JSON.parse(file.body) as {
      dataset: string;
      report: {
        totals: { classes: number; students: number; aiCostMicros: number };
        classes: Array<{ className: string; students: number }>;
      };
    };
    expect(payload.dataset).toBe("org");
    expect(payload.report.totals).toMatchObject({
      classes: 1,
      students: 1,
      aiCostMicros: 1500,
    });
    expect(payload.report.classes[0]).toMatchObject({
      className: `导出七（1）班-${suffix}`,
      students: 1,
    });
  });

  it("成员名单 CSV 与 JSON 使用角色中文标签", async () => {
    const csv = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "members", "csv"),
    );
    expect(csv.rows).toBe(3);
    expect(csv.body).toContain("姓名,邮箱,角色,状态,加入时间");
    expect(csv.body).toContain(`export-teacher-${suffix}@test.local`);
    expect(csv.body).toContain("教师");

    const json = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "members", "json"),
    );
    const payload = JSON.parse(json.body) as {
      stats: { total: number };
      members: Array<{ email: string; role: string }>;
    };
    expect(payload.stats.total).toBe(3);
    expect(
      payload.members.find((row) => row.email === `export-teacher-${suffix}@test.local`)
        ?.role,
    ).toBe("teacher");
  });

  it("AI 用量导出包含任务与总量", async () => {
    const csv = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "ai-usage", "csv"),
    );
    expect(csv.rows).toBe(1);
    expect(csv.body).toContain("diagnosis_explain");

    const json = await withTenant(ownerCtx, (tx) =>
      buildExportFile(tx, ownerCtx, "ai-usage", "json"),
    );
    const payload = JSON.parse(json.body) as {
      report: { totals: { runs: number; costMicros: number } };
    };
    expect(payload.report.totals).toMatchObject({ runs: 1, costMicros: 1500 });
  });

  it("普通教师不能导出机构数据", async () => {
    await expect(
      withTenant(teacherCtx, (tx) => buildExportFile(tx, teacherCtx, "org", "csv")),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      withTenant(teacherCtx, (tx) => getExportOverview(tx, teacherCtx)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("导出写入审计并出现在导出记录中", async () => {
    await withTenant(ownerCtx, async (tx) => {
      await recordExport(tx, ownerCtx, "members", "csv", 3);
      const history = await listExportHistory(tx, ownerCtx);
      expect(history[0]).toMatchObject({
        dataset: "members",
        format: "csv",
        rows: 3,
        actorName: "导出所有者",
      });
    });

    const overview = await withTenant(ownerCtx, (tx) =>
      getExportOverview(tx, ownerCtx),
    );
    expect(overview.history).toHaveLength(1);
  });
});
