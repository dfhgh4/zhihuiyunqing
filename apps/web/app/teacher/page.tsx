"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { PortalBanner } from "@/components/portal-banner";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";
import { ROLE_LABEL } from "@/lib/portals";
import { subjectName } from "@/lib/subjects";

type Workspace = {
  id: string;
  name: string;
  type: string;
  role: string;
  slug: string | null;
};

type Me = {
  user: { id: string; name: string | null; email: string | null };
  activeOrgId: string;
  role: string;
  workspaces: Workspace[];
};

type ClassView = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
  academicYear: string | null;
  joinCode: string | null;
  status: string;
};

type AssignmentRow = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  status: string;
  dueAt: string | null;
  questionCount: number;
  submissionCount: number;
  pendingGrading: number;
};

const ASSIGNMENT_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

export default function TeacherHomePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const meData = await api<Me>("/api/me");
      setMe(meData);
      const workspace = meData.workspaces.find(
        (item) => item.id === meData.activeOrgId,
      );
      const institution =
        workspace?.type === "school" || workspace?.type === "training";
      if (institution) {
        const [classData, assignmentData] = await Promise.all([
          api<{ classes: ClassView[] }>("/api/classes"),
          api<{ assignments: AssignmentRow[] }>("/api/teacher/assignments"),
        ]);
        setClasses(classData.classes);
        setAssignments(assignmentData.assignments);
      } else {
        setClasses([]);
        setAssignments([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载教师工作台失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeWorkspace = me?.workspaces.find(
    (item) => item.id === me.activeOrgId,
  );
  const isInstitution =
    activeWorkspace?.type === "school" || activeWorkspace?.type === "training";
  const pendingGrading = useMemo(
    () => assignments.reduce((sum, item) => sum + item.pendingGrading, 0),
    [assignments],
  );

  async function createOrg() {
    if (!orgName.trim() || !orgSlug.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await api<{ org: { name: string } }>("/api/workspaces", {
        method: "POST",
        body: JSON.stringify({
          name: orgName.trim(),
          slug: orgSlug.trim().toLowerCase(),
          type: "school",
        }),
      });
      setOrgName("");
      setOrgSlug("");
      setStatus(`已创建机构「${result.org.name}」并切换为当前工作区`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建机构失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载教师工作台…" lines={4} />;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 教学空间"
        title="教师工作台"
        lede="先看班级整体掌握度，再决定讲什么、练什么；作业发布后自动判分，批改只处理需要人判断的部分。"
        actions={
          activeWorkspace ? (
            <span className="tag">
              {activeWorkspace.name} · {ROLE_LABEL[me?.role ?? ""] ?? me?.role}
            </span>
          ) : undefined
        }
      />

      <PortalBanner
        icon={isInstitution ? "cap" : "compass"}
        eyebrow="教学总览"
        title={
          isInstitution
            ? "把时间留给教学，把判断交给证据"
            : "从一个班级开始，建立你的教学空间"
        }
        lede={
          isInstitution
            ? "班级学情、作业发布与批改已经拆成独立页面；工作台只保留今天最需要处理的信号。"
            : "个人空间可以继续自学；创建机构工作区后，才能建班、邀请学生、布置作业并查看班级学情。"
        }
        stats={
          isInstitution
            ? [
                { value: classes.length, label: "任教班级" },
                { value: assignments.length, label: "作业" },
                { value: pendingGrading, label: "待批改" },
              ]
            : undefined
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/">
          <Icon name="home" size={15} />
          返回首页
        </Link>
        {isInstitution && (
          <>
            <Link className="btn btn-ghost btn-sm" href="/teacher/classes">
              <Icon name="users" size={15} />
              全部班级
            </Link>
            <Link className="btn btn-ghost btn-sm" href="/teacher/assignments">
              <Icon name="clipboard" size={15} />
              全部作业
            </Link>
            <Link className="btn" href="/teacher/assignments/new">
              <Icon name="clipboard" size={15} />
              布置作业
            </Link>
          </>
        )}
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {!isInstitution && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title has-icon">
              <span className="title-icon">
                <Icon name="settings" size={16} />
              </span>
              创建机构工作区
            </h2>
            <span className="sheet-note">个人空间不承载班级数据</span>
          </div>
          <p className="hint">
            当前工作区是个人空间。创建一个机构工作区后，才能建班、邀请学生和布置作业；数据仍按
            org_id 隔离。
          </p>
          <div className="content-form">
            <label className="field">
              <span className="label">机构名称</span>
              <input
                className="input"
                value={orgName}
                onChange={(event) => setOrgName(event.target.value)}
                placeholder="例如：七年级数学实验班"
              />
            </label>
            <label className="field">
              <span className="label">学校编码（slug）</span>
              <input
                className="input"
                value={orgSlug}
                onChange={(event) => setOrgSlug(event.target.value)}
                placeholder="例如：demo-school"
              />
            </label>
            <div className="content-actions">
              <button
                className="btn"
                type="button"
                onClick={createOrg}
                disabled={busy || !orgName.trim() || !orgSlug.trim()}
              >
                {busy ? "创建中…" : "创建并切换"}
              </button>
            </div>
          </div>
        </section>
      )}

      {isInstitution && (
        <div className="dash-grid">
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="users" size={15} />
                </span>
                任教班级
              </h2>
              <Link className="section-link" href="/teacher/classes">
                全部班级
              </Link>
            </div>
            {classes.length === 0 ? (
              <EmptyState
                title="还没有班级"
                description="创建班级后可以邀请学生、布置作业并查看班级学情。"
                action={
                  <Link className="btn btn-sm" href="/teacher/classes">
                    创建班级
                  </Link>
                }
              />
            ) : (
              <ul className="content-list">
                {classes.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="content-list-item"
                      href={`/teacher/classes/${item.id}`}
                    >
                      <span>{item.name}</span>
                      <span className="candidate-meta">
                        {item.grade} 年级 · {subjectName(item.subjectId ?? "math")}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="clipboard" size={15} />
                </span>
                最近作业
              </h2>
              <Link className="section-link" href="/teacher/assignments">
                全部作业
              </Link>
            </div>
            {assignments.length === 0 ? (
              <EmptyState
                title="还没有作业"
                description="选择班级和知识点后可以创建作业草稿。"
                action={
                  <Link className="btn btn-sm" href="/teacher/assignments/new">
                    布置作业
                  </Link>
                }
              />
            ) : (
              <ul className="task-list">
                {assignments.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Link
                      className="task-item"
                      href={`/teacher/assignments/${item.id}`}
                      style={{ textDecoration: "none" }}
                    >
                      <span className="task-check">
                        <Icon name="clipboard" size={17} />
                      </span>
                      <div className="task-main">
                        <strong>{item.title}</strong>
                        <span>
                          {item.className ?? "班级"} · 截止{" "}
                          {formatAssignmentDate(item.dueAt)}
                        </span>
                      </div>
                      <span className="task-side">
                        {item.pendingGrading > 0
                          ? `待批改 ${item.pendingGrading}`
                          : ASSIGNMENT_STATUS_LABEL[item.status] ?? item.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
