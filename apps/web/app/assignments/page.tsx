"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  ASSIGNMENT_STATUS_LABEL,
  formatAssignmentDate,
} from "@/lib/assignment-format";

type AssignmentItem = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  description: string | null;
  status: string;
  dueAt: string | null;
  createdAt: string;
  questionCount: number;
  submissionId: string | null;
  submissionStatus: string | null;
  score: number | null;
};

export default function AssignmentsPage() {
  const [items, setItems] = useState<AssignmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ assignments: AssignmentItem[] }>(
        "/api/student/assignments",
      );
      setItems(data.assignments);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载作业失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <LoadingState label="正在加载作业…" lines={3} />;
  }

  return (
    <div>
      <PageHeader
        title="我的作业"
        lede="查看教师发布的作业，完成客观题后提交；主观题由教师批改。"
        actions={<span className="tag">{items.length} 份</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/student">
          返回学习首页
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">作业列表</h2>
          <span className="sheet-note">按发布时间倒序</span>
        </div>
        {items.length === 0 ? (
          <EmptyState
            title="还没有作业"
            description="教师发布作业后会出现在这里；如果刚激活账号，请确认已加入班级。"
          />
        ) : (
          <ul className="content-list">
            {items.map((item) => (
              <li key={item.id}>
                <Link className="content-list-item" href={`/assignments/${item.id}`}>
                  <span>{item.title}</span>
                  <span className="candidate-meta">
                    {item.className ?? "班级"} · {item.questionCount} 题 · 截止{" "}
                    {formatAssignmentDate(item.dueAt)}
                  </span>
                  <span className="candidate-meta">
                    {item.submissionId
                      ? `${ASSIGNMENT_STATUS_LABEL[item.submissionStatus ?? ""] ?? item.submissionStatus}${item.score !== null ? ` · ${item.score} 分` : ""}`
                      : "待完成"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
