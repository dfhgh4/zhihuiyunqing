"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type AuditEntry = {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  before: unknown;
  after: unknown;
  actorId: string | null;
  actorName: string | null;
  createdAt: string;
};

const ACTION_LABEL: Record<string, string> = {
  "org.created": "创建机构",
  "class.created": "创建班级",
  "class.student_invited": "邀请学生",
  "class.teacher_added": "添加教师",
  "student.activated": "学生激活",
  "student.activation_reissued": "重发激活码",
  "assignment.created": "创建作业",
  "assignment.published": "发布作业",
  "submission.submitted": "学生提交",
  "submission.graded": "教师批改",
  "guardian.link_created": "建立家长授权",
  "guardian.link_revoked": "撤回家长授权",
  "guardian.link_updated": "更新家长授权",
  "entitlement.granted": "发放权益",
  "member.added": "添加成员",
  "member.updated": "调整成员",
  "admin.export": "导出数据",
  "content.submitted": "提交内容审核",
  "teacher.prepare.generated": "AI 备课生成",
  "class.report.exported": "导出班级报告",
  "appeal.resolved": "处理申诉",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await api<{ entries: AuditEntry[] }>("/api/admin/audit?limit=100");
    setEntries(data.entries);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载审计日志失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [load]);

  if (loading) {
    return <LoadingState label="正在加载审计日志…" lines={3} />;
  }

  return (
    <div>
      <PageHeader
        title="审计日志"
        lede="班级、作业、提交、批改、学生激活等敏感操作写入 audit_log；仅机构管理员可查看。"
        actions={<span className="tag">{entries.length} 条</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构后台
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          教师台
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}

      {!error && entries.length === 0 && (
        <p className="hint">还没有审计记录。</p>
      )}

      {entries.length > 0 && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">最近操作</h2>
            <span className="sheet-note">按时间倒序</span>
          </div>
          <ul className="version-list">
            {entries.map((entry) => (
              <li className="version-item" key={entry.id}>
                <div className="version-head">
                  <strong>{ACTION_LABEL[entry.action] ?? entry.action}</strong>
                  <span className="candidate-meta">
                    {entry.actorName ?? entry.actorId?.slice(0, 8) ?? "系统"} ·{" "}
                    {formatDate(entry.createdAt)}
                  </span>
                </div>
                <p className="version-text">
                  {entry.targetType ?? "—"} / {entry.targetId ?? "—"}
                  {entry.after ? ` · ${JSON.stringify(entry.after)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
