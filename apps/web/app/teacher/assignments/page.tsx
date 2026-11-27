"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";

type ClassView = { id: string; name: string };

type AssignmentRow = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  status: string;
  dueAt: string | null;
  createdAt: string;
  questionCount: number;
  submissionCount: number;
  pendingGrading: number;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

export default function TeacherAssignmentsPage() {
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [items, setItems] = useState<AssignmentRow[]>([]);
  const [classId, setClassId] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setClassId(params.get("classId") ?? "");
  }, []);

  const loadClasses = useCallback(async () => {
    const data = await api<{ classes: ClassView[] }>("/api/classes");
    setClasses(data.classes);
  }, []);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams();
      if (classId) query.set("classId", classId);
      if (status) query.set("status", status);
      const suffix = query.toString() ? `?${query.toString()}` : "";
      const data = await api<{ assignments: AssignmentRow[] }>(
        `/api/teacher/assignments${suffix}`,
      );
      setItems(data.assignments);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载作业失败");
    } finally {
      setLoading(false);
    }
  }, [classId, status]);

  useEffect(() => {
    void loadClasses().catch((err) => {
      setError(err instanceof Error ? err.message : "加载班级失败");
    });
  }, [loadClasses]);

  useEffect(() => {
    void loadAssignments();
  }, [loadAssignments]);

  const newHref = classId
    ? `/teacher/assignments/new?classId=${classId}`
    : "/teacher/assignments/new";

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 作业"
        title="作业管理"
        lede="创建、发布和批改作业；待批改数量按学生提交计算。"
        actions={<span className="tag">{items.length} 份作业</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          返回教师台
        </Link>
        <Link className="btn" href={newHref}>
          布置作业
        </Link>
      </PageActions>

      <div className="content-form">
        <label className="field">
          <span className="label">班级</span>
          <select
            className="input"
            value={classId}
            onChange={(event) => setClassId(event.target.value)}
          >
            <option value="">全部班级</option>
            {classes.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">状态</span>
          <select
            className="input"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">全部状态</option>
            <option value="draft">草稿</option>
            <option value="published">已发布</option>
            <option value="archived">已归档</option>
          </select>
        </label>
      </div>

      {error && <ErrorState message={error} onRetry={loadAssignments} />}

      {loading ? (
        <LoadingState label="正在加载作业…" lines={4} />
      ) : (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">作业列表</h2>
            <span className="sheet-note">按创建时间倒序</span>
          </div>
          {items.length === 0 ? (
            <EmptyState
              title="还没有作业"
              description="选择班级和知识点后可以创建作业草稿，检查无误再发布。"
              action={
                <Link className="btn" href={newHref}>
                  布置第一份作业
                </Link>
              }
            />
          ) : (
            <ul className="content-list">
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    className="content-list-item"
                    href={`/teacher/assignments/${item.id}`}
                  >
                    <span>{item.title}</span>
                    <span className="candidate-meta">
                      {item.className ?? "班级"} · {item.questionCount} 题 · 截止{" "}
                      {formatAssignmentDate(item.dueAt)}
                    </span>
                    <span className="candidate-meta">
                      {STATUS_LABEL[item.status] ?? item.status} · 提交{" "}
                      {item.submissionCount} · 待批改 {item.pendingGrading}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
