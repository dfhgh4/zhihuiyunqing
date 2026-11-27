"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";
import { subjectName } from "@/lib/subjects";

type ClassView = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
  joinCode: string | null;
  status: string;
};

type Member = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
  joinedAt: string;
};

type ClassDetail = { klass: ClassView; members: Member[] };

type InviteResult = {
  studentId: string;
  name: string;
  studentCode: string;
  activationCode: string;
  activationExpiresAt: string;
};

export default function ClassStudentsPage() {
  const params = useParams<{ id: string }>();
  const classId = params.id;
  const [detail, setDetail] = useState<ClassDetail | null>(null);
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
      setDetail(await api<ClassDetail>(`/api/classes/${classId}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级失败");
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

  async function reissueActivation(studentId: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ student: InviteResult }>(
        `/api/classes/${classId}/students/${studentId}/reactivate`,
        { method: "POST" },
      );
      setInvite(data.student);
      setStatus("已重发激活码，旧密码与旧激活码失效");
    } catch (err) {
      setError(err instanceof Error ? err.message : "重发激活码失败");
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

  if (loading) return <LoadingState label="正在加载班级成员…" lines={4} />;
  if (error && !detail) {
    return <ErrorState message={error} onRetry={load} />;
  }
  if (!detail) return null;

  const teachers = detail.members.filter((member) =>
    ["teacher", "assistant", "owner", "admin"].includes(member.role),
  );
  const students = detail.members.filter((member) => member.role === "student");

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 班级成员"
        title={`${detail.klass.name} · 学生与教师`}
        lede={`${detail.klass.grade} 年级 · ${subjectName(detail.klass.subjectId ?? "math")}。学生可用学号 + 激活码进入班级。`}
        backHref={`/teacher/classes/${classId}`}
        backLabel="返回班级学情"
        actions={<span className="tag">{students.length} 名学生</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href={`/teacher/classes/${classId}`}>
          返回班级学情
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher/classes">
          全部班级
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher/assignments">
          作业列表
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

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
          <h2 className="sheet-title">邀请学生</h2>
          <span className="sheet-note">学号在当前机构唯一</span>
        </div>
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
          <h2 className="sheet-title">学生名单</h2>
          <span className="sheet-note">{students.length} 人</span>
        </div>
        {students.length === 0 ? (
          <EmptyState
            title="还没有学生"
            description="生成激活码后把学号与激活码交给学生，学生激活后会出现在这里。"
          />
        ) : (
          <ul className="version-list">
            {students.map((student) => (
              <li className="version-item" key={student.userId}>
                <div className="version-head">
                  <strong>{student.name ?? "未命名学生"}</strong>
                  <span className="candidate-meta">
                    {student.email ?? "无邮箱"} · 加入于{" "}
                    {formatAssignmentDate(student.joinedAt)}
                  </span>
                </div>
                <div className="content-actions">
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/teacher/classes/${classId}/students/${student.userId}`}
                  >
                    查看学情
                  </Link>
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => void reissueActivation(student.userId)}
                    disabled={busy}
                  >
                    重发激活码
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">任课教师</h2>
          <span className="sheet-note">{teachers.length} 人</span>
        </div>
        <ul className="version-list">
          {teachers.map((teacher) => (
            <li className="version-item" key={teacher.userId}>
              <div className="version-head">
                <strong>{teacher.name ?? teacher.email ?? "未命名教师"}</strong>
                <span className="candidate-meta">{teacher.role}</span>
              </div>
            </li>
          ))}
        </ul>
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
          <p className="hint">只有机构管理员可以添加教师。</p>
        </div>
      </section>
    </div>
  );
}
