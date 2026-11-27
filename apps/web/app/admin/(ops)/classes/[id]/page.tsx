"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import type { AdminClassDetail } from "@/lib/admin-class-service";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";
import { subjectName } from "@/lib/subjects";

type InviteResult = {
  studentId: string;
  name: string;
  studentCode: string;
  activationCode: string;
  activationExpiresAt: string;
};

export default function AdminClassDetailPage() {
  const params = useParams<{ id: string }>();
  const classId = params.id;
  const [detail, setDetail] = useState<AdminClassDetail | null>(null);
  const [studentName, setStudentName] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [teacherEmail, setTeacherEmail] = useState("");
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api<AdminClassDetail>(`/api/admin/classes/${classId}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级详情失败");
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function inviteStudent() {
    if (!studentName.trim() || !studentCode.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ student: InviteResult }>(
        `/api/classes/${classId}/students`,
        {
          method: "POST",
          body: JSON.stringify({
            name: studentName.trim(),
            studentCode: studentCode.trim(),
          }),
        },
      );
      setInvite(data.student);
      setStudentName("");
      setStudentCode("");
      setStatus("已生成学号与一次性激活码，请交给学生");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "邀请学生失败");
    } finally {
      setBusy(false);
    }
  }

  async function addTeacher() {
    if (!teacherEmail.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/classes/${classId}/teachers`, {
        method: "POST",
        body: JSON.stringify({ email: teacherEmail.trim() }),
      });
      setTeacherEmail("");
      setStatus("已添加教师");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加教师失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载班级详情…" lines={4} />;
  if (error && !detail) return <ErrorState message={error} onRetry={load} />;
  if (!detail) return null;

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 班级详情"
        title={detail.klass.name}
        lede={`${detail.klass.grade} 年级 · ${subjectName(detail.klass.subjectId ?? "math")} · 班级码 ${detail.klass.joinCode ?? "—"}`}
        backHref="/admin/classes"
        backLabel="返回班级管理"
        actions={<span className="tag">{detail.students.length} 名学生</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin/classes">
          返回班级管理
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/classes/${classId}`}
        >
          查看班级学情
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="metric-strip" aria-label="班级概览">
        <div className="metric">
          <div className="metric-value">{detail.klass.teachers}</div>
          <div className="metric-label">教师</div>
        </div>
        <div className="metric">
          <div className="metric-value">{detail.klass.assistants}</div>
          <div className="metric-label">助教</div>
        </div>
        <div className="metric">
          <div className="metric-value">{detail.students.length}</div>
          <div className="metric-label">学生</div>
        </div>
        <div className="metric">
          <div className="metric-value">{detail.klass.assignments}</div>
          <div className="metric-label">作业</div>
        </div>
      </section>

      {invite && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">学生激活信息</h2>
            <span className="tag tag-green">仅显示一次</span>
          </div>
          <p className="hint">
            学生 {invite.name} · 学号 {invite.studentCode} · 激活码{" "}
            <strong>{invite.activationCode}</strong>
          </p>
          <p className="hint">
            有效期至 {formatAssignmentDate(invite.activationExpiresAt)}
          </p>
        </section>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">学生花名册</h2>
          <span className="sheet-note">{detail.students.length} 人</span>
        </div>
        {detail.students.length === 0 ? (
          <p className="hint">还没有学生，生成激活码后交给学生激活。</p>
        ) : (
          <ul className="version-list">
            {detail.students.map((student) => (
              <li className="version-item" key={student.userId}>
                <div className="version-head">
                  <strong>{student.name ?? "未命名学生"}</strong>
                  <span className="candidate-meta">
                    加入于 {formatAssignmentDate(student.joinedAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="content-form">
          <label className="field">
            <span className="label">学生姓名</span>
            <input
              className="input"
              value={studentName}
              onChange={(event) => setStudentName(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="label">学号</span>
            <input
              className="input"
              value={studentCode}
              onChange={(event) => setStudentCode(event.target.value)}
              placeholder="例如：2026001"
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={inviteStudent}
              disabled={busy || !studentName.trim() || !studentCode.trim()}
            >
              {busy ? "生成中…" : "生成激活码"}
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">任课教师</h2>
          <span className="sheet-note">{detail.teachers.length} 人</span>
        </div>
        {detail.teachers.length === 0 ? (
          <p className="hint">还没有任课教师。</p>
        ) : (
          <ul className="version-list">
            {detail.teachers.map((teacher) => (
              <li className="version-item" key={teacher.userId}>
                <div className="version-head">
                  <strong>{teacher.name ?? teacher.email ?? "未命名教师"}</strong>
                  <span className="candidate-meta">{teacher.role}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="content-form">
          <label className="field">
            <span className="label">教师邮箱（已注册）</span>
            <input
              className="input"
              type="email"
              value={teacherEmail}
              onChange={(event) => setTeacherEmail(event.target.value)}
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={addTeacher}
              disabled={busy || !teacherEmail.trim()}
            >
              {busy ? "添加中…" : "添加教师"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
