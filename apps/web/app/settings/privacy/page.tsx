"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";

type GuardianLink = {
  id: string;
  status: string;
  relation: string;
  createdAt: string;
  guardianName: string | null;
  guardianEmail: string | null;
  guardianPhone: string | null;
  consentVersion: string | null;
  consentGrantedAt: string | null;
  consentRevokedAt: string | null;
};

type ParentStudent = {
  linkId: string;
  studentUserId: string;
  studentName: string | null;
  relation: string;
  consentVersion: string;
  grantedAt: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  pending: "待接受",
  accepted: "已接受",
  active: "已生效",
  revoked: "已撤回",
  expired: "已过期",
};

export default function PrivacyPage() {
  const [links, setLinks] = useState<GuardianLink[]>([]);
  const [students, setStudents] = useState<ParentStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [linkData, studentData] = await Promise.all([
        api<{ links: GuardianLink[] }>("/api/guardian/links").catch(() => ({
          links: [],
        })),
        api<{ students: ParentStudent[] }>("/api/parent/students").catch(() => ({
          students: [],
        })),
      ]);
      setLinks(linkData.links);
      setStudents(studentData.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载授权信息失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState label="正在加载授权信息…" lines={3} />;

  return (
    <div>
      <PageHeader
        eyebrow="账号与设置 · 隐私"
        title="授权与数据"
        lede="查看监护人授权记录与已授权孩子的数据入口。撤回授权仍由学生在学员端发起。"
        backHref="/settings"
        backLabel="返回账号信息"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/settings">
          返回账号信息
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">我作为学生的监护人授权</h2>
          <span className="sheet-note">{links.length} 条</span>
        </div>
        {links.length === 0 ? (
          <p className="hint">
            当前账号没有作为学生发起的监护人邀请。可以到学员端「家长授权」创建邀请。
          </p>
        ) : (
          <ul className="version-list">
            {links.map((link) => (
              <li className="version-item" key={link.id}>
                <div className="version-head">
                  <strong>
                    {link.guardianName ?? link.guardianEmail ?? link.guardianPhone ?? "待绑定监护人"}
                  </strong>
                  <span className="tag">
                    {STATUS_LABEL[link.status] ?? link.status}
                  </span>
                </div>
                <p className="candidate-meta">
                  关系 {link.relation} · 同意版本 {link.consentVersion ?? "—"} ·
                  授权于 {formatAssignmentDate(link.consentGrantedAt)}
                  {link.consentRevokedAt
                    ? ` · 撤回于 ${formatAssignmentDate(link.consentRevokedAt)}`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="content-actions">
          <Link className="btn btn-ghost btn-sm" href="/guardian">
            打开家长授权
          </Link>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">我作为家长已授权的孩子</h2>
          <span className="sheet-note">{students.length} 个</span>
        </div>
        {students.length === 0 ? (
          <EmptyState
            title="还没有已授权孩子"
            description="孩子创建家长邀请并由你接受后，会出现在这里。"
          />
        ) : (
          <ul className="version-list">
            {students.map((student) => (
              <li className="version-item" key={student.linkId}>
                <div className="version-head">
                  <strong>{student.studentName ?? "学生账号"}</strong>
                  <span className="candidate-meta">
                    关系 {student.relation} · 同意版本 {student.consentVersion} ·
                    授权于 {formatAssignmentDate(student.grantedAt)}
                  </span>
                </div>
                <div className="content-actions">
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/parent/reports?studentId=${student.studentUserId}`}
                  >
                    查看周报
                  </Link>
                  <a
                    className="btn btn-ghost btn-sm"
                    href={`/api/parent/students/${student.studentUserId}/export`}
                    download
                  >
                    导出学习数据
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="hint">
        数据导出只包含已授权孩子在当前工作区的学习记录；撤回授权后链接会立即失效。
      </p>
    </div>
  );
}
