"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Student = {
  linkId: string;
  studentUserId: string;
  orgId: string;
  studentName: string | null;
  relation: string;
  consentVersion: string;
  grantedAt: string | null;
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export default function ParentChildrenPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ students: Student[] }>("/api/parent/students");
      setStudents(data.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载孩子列表失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState label="正在加载孩子与授权…" lines={3} />;

  return (
    <div>
      <PageHeader
        eyebrow="家长端 · 孩子与授权"
        title="孩子与授权"
        lede="这里只展示已明确授权的孩子。授权范围与同意版本来自孩子的家长邀请记录。"
        actions={<span className="tag">{students.length} 个孩子</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/parent">
          返回家长首页
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/parent/reports">
          查看周报
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}

      {students.length === 0 ? (
        <EmptyState
          title="还没有授权孩子"
          description="请让孩子登录学习空间，在「家长授权」中创建邀请；你接受邀请后会出现在这里。"
        />
      ) : (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">已授权孩子</h2>
            <span className="sheet-note">按授权时间倒序</span>
          </div>
          <ul className="version-list">
            {students.map((student) => (
              <li className="version-item" key={student.linkId}>
                <div className="version-head">
                  <strong>{student.studentName ?? "学生账号"}</strong>
                  <span className="tag tag-green">已授权</span>
                </div>
                <p className="candidate-meta">
                  关系 {student.relation} · 同意版本 {student.consentVersion} ·
                  授权于 {formatDate(student.grantedAt)}
                </p>
                <div className="content-actions">
                  <Link
                    className="btn btn-sm"
                    href={`/parent/reports?studentId=${student.studentUserId}`}
                  >
                    查看周报
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="hint">
        如需撤回授权，请让孩子在学员端「家长授权」中操作；撤回后本页与周报会立即失去访问权限。
      </p>
    </div>
  );
}
