import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditLog,
  db,
  jobs,
  memberships,
  orgs,
  users,
  withTenant,
} from "@k12/db";

import {
  getAdminJobOverview,
  retryAdminJob,
} from "../lib/admin-job-service";
import {
  createExportJob,
  getExportJobFile,
  listExportJobs,
} from "../lib/export-job-service";

const orgId = randomUUID();
const ownerId = randomUUID();
const teacherId = randomUUID();
const failedJobId = randomUUID();
const succeededJobId = randomUUID();
const suffix = randomUUID().slice(0, 8);

const ownerCtx = { orgId, userId: ownerId, role: "owner" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `任务中心测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: ownerId, name: "任务所有者", email: `jobs-owner-${suffix}@test.local` },
    { id: teacherId, name: "任务教师", email: `jobs-teacher-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: ownerId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
  ]);
  await db.insert(jobs).values([
    {
      id: failedJobId,
      orgId,
      type: "weekly_report",
      status: "failed",
      payload: {},
      error: "脚本超时",
      attempts: 2,
      createdBy: ownerId,
    },
    {
      id: succeededJobId,
      orgId,
      type: "retention_cleanup",
      status: "succeeded",
      payload: {},
      attempts: 1,
      createdBy: ownerId,
    },
  ]);
});

afterAll(async () => {
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId));
  await db.delete(jobs).where(eq(jobs.orgId, orgId));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db.delete(users).where(inArray(users.id, [ownerId, teacherId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("机构导出任务", () => {
  it("生成导出任务并可从快照下载", async () => {
    const job = await withTenant(ownerCtx, (tx) =>
      createExportJob(tx, ownerCtx, "org", "csv"),
    );
    expect(job.status).toBe("succeeded");
    expect(job.format).toBe("csv");

    const jobsList = await withTenant(ownerCtx, (tx) =>
      listExportJobs(tx, ownerCtx),
    );
    expect(jobsList.some((row) => row.id === job.id)).toBe(true);

    const file = await withTenant(ownerCtx, (tx) =>
      getExportJobFile(tx, ownerCtx, job.id),
    );
    expect(file.filename).toMatch(/^org-report-.*\.csv$/);
    expect(file.body).toContain("机构报表");
    expect(file.body).toContain(orgId);
  });

  it("普通教师不能创建或下载导出任务", async () => {
    await expect(
      withTenant(teacherCtx, (tx) =>
        createExportJob(tx, teacherCtx, "members", "json"),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("后台任务中心", () => {
  it("统计任务状态并列出最近任务", async () => {
    const overview = await withTenant(ownerCtx, (tx) =>
      getAdminJobOverview(tx, ownerCtx),
    );
    expect(overview.counts.failed).toBe(1);
    expect(overview.counts.succeeded).toBeGreaterThanOrEqual(1);
    expect(overview.jobs.some((row) => row.id === failedJobId)).toBe(true);
  });

  it("失败任务可以重新入队，成功任务返回冲突", async () => {
    const retried = await withTenant(ownerCtx, (tx) =>
      retryAdminJob(tx, ownerCtx, failedJobId),
    );
    expect(retried).toMatchObject({
      status: "queued",
      attempts: 0,
      error: null,
    });

    await expect(
      withTenant(ownerCtx, (tx) => retryAdminJob(tx, ownerCtx, succeededJobId)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("普通教师不能查看任务中心或重试任务", async () => {
    await expect(
      withTenant(teacherCtx, (tx) => getAdminJobOverview(tx, teacherCtx)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      withTenant(teacherCtx, (tx) => retryAdminJob(tx, teacherCtx, failedJobId)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
