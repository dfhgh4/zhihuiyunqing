"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/icons";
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
  const [bindChannel, setBindChannel] = useState<"email" | "phone">("email");
  const [bindSubject, setBindSubject] = useState("");
  const [teacherEmail, setTeacherEmail] = useState("");
  const [parentTarget, setParentTarget] = useState<{
    userId: string;
    name: string | null;
  } | null>(null);
  const [parentChannel, setParentChannel] = useState<"email" | "phone">("email");
  const [parentSubject, setParentSubject] = useState("");
  const [parentInvite, setParentInvite] = useState<{
    acceptPath: string;
    mailDelivered: boolean;
  } | null>(null);
  const [parentPending, setParentPending] = useState<
    Array<{
      id: string;
      email: string | null;
      phone: string | null;
      expiresAt: string;
    }>
  >([]);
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

  async function bindStudent() {
    if (!bindSubject.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ student: { name: string | null } }>(
        `/api/classes/${classId}/students/bind`,
        {
          method: "POST",
          body: JSON.stringify({
            channel: bindChannel,
            subject: bindSubject.trim(),
          }),
        },
      );
      setBindSubject("");
      setStatus(
        `已绑定学员 ${data.student.name ?? ""}，对方可用原邮箱或手机号登录`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "绑定学员失败");
    } finally {
      setBusy(false);
    }
  }

  function parentInviteApi(studentId: string) {
    return `/api/classes/${classId}/students/${studentId}/guardian-invitations`;
  }

  async function loadParentPending(studentId: string) {
    try {
      const data = await api<{
        invitations: Array<{
          id: string;
          email: string | null;
          phone: string | null;
          expiresAt: string;
        }>;
      }>(parentInviteApi(studentId));
      setParentPending(data.invitations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载家长邀请失败");
    }
  }

  function openParentBind(student: { userId: string; name: string | null }) {
    setParentTarget({ userId: student.userId, name: student.name });
    setParentChannel("email");
    setParentSubject("");
    setParentInvite(null);
    setParentPending([]);
    void loadParentPending(student.userId);
  }

  async function inviteParent() {
    if (!parentTarget || !parentSubject.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{
        invitation: { expiresAt: string };
        acceptPath: string;
        mailDelivered: boolean;
      }>(parentInviteApi(parentTarget.userId), {
        method: "POST",
        body: JSON.stringify({
          channel: parentChannel,
          subject: parentSubject.trim(),
        }),
      });
      setParentInvite({
        acceptPath: data.acceptPath,
        mailDelivered: data.mailDelivered,
      });
      setParentSubject("");
      setStatus(
        data.mailDelivered
          ? "已生成家长绑定链接，并发送邮件"
          : "已生成家长绑定链接，请复制后发给家长",
      );
      await loadParentPending(parentTarget.userId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成家长绑定链接失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyParentLink() {
    if (!parentInvite) return;
    const url = `${window.location.origin}${parentInvite.acceptPath}`;
    try {
      await navigator.clipboard.writeText(url);
      setStatus("家长绑定链接已复制");
    } catch {
      setStatus("复制失败，请手动选择链接复制");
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
      <header className="study-head">
        <div>
          <h1 className="study-title">{detail.klass.name}</h1>
          <p className="study-lede">
            {detail.klass.grade} 年级 ·{" "}
            {subjectName(detail.klass.subjectId ?? "math")} · 班级码{" "}
            {detail.klass.joinCode ?? "—"}
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{detail.students.length} 名学生</span>
        </div>
      </header>

      <div className="study-toolbar">
        <Link className="study-link" href="/admin/classes">
          返回班级管理
        </Link>
        <Link
          className="study-link"
          href={`/teacher/classes/${classId}`}
        >
          查看班级学情
        </Link>
        <Link className="study-link" href="/admin">
          机构概览
        </Link>
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="review-summary" aria-label="班级概览">
        <div className="review-stat">
          <b>{detail.klass.teachers}</b>
          <span>教师</span>
        </div>
        <div className="review-stat">
          <b>{detail.klass.assistants}</b>
          <span>助教</span>
        </div>
        <div className="review-stat">
          <b>{detail.students.length}</b>
          <span>学生</span>
        </div>
        <div className="review-stat">
          <b>{detail.klass.assignments}</b>
          <span>作业</span>
        </div>
      </section>

      {invite && (
        <section className="study-next" aria-label="学生激活信息">
          <div>
            <span className="tag tag-green">仅显示一次</span>
            <strong>
              {invite.name} · 学号 {invite.studentCode}
            </strong>
            <p>
              激活码 {invite.activationCode} · 有效期至{" "}
              {formatAssignmentDate(invite.activationExpiresAt)}
            </p>
          </div>
        </section>
      )}

      <div className="study-grid" style={{ marginTop: 16 }}>
        <div className="today-main">
          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="users" size={15} />
                </span>
                学生花名册
              </h2>
              <span className="tag">{detail.students.length} 人</span>
            </div>
            {detail.students.length === 0 ? (
              <p className="hint">还没有学生，可生成激活码或绑定已注册账号。</p>
            ) : (
              <ul className="version-list">
                {detail.students.map((student) => (
                  <li className="version-item" key={student.userId}>
                    <div className="version-head">
                      <strong>{student.name ?? "未命名学生"}</strong>
                      <span className="candidate-meta">
                        {student.email ?? student.phone ?? "未绑定联系方式"} · 加入于{" "}
                        {formatAssignmentDate(student.joinedAt)}
                      </span>
                    </div>
                    <div className="study-actions" style={{ marginTop: 8 }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={() => openParentBind(student)}
                      >
                        绑定家长
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <details className="study-details" open>
              <summary>邀请学生</summary>
              <div className="study-fields">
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
              </div>
              <div className="study-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={inviteStudent}
                  disabled={busy || !studentName.trim() || !studentCode.trim()}
                >
                  {busy ? "生成中…" : "生成激活码"}
                </button>
              </div>
            </details>

            <details className="study-details">
              <summary>绑定已有学员</summary>
              <p className="hint">
                学员需先用邮箱或手机号自助注册；绑定后保留原登录方式，不生成学号。
              </p>
              <div className="content-actions" role="group" aria-label="绑定方式">
                <button
                  className={`btn btn-sm${bindChannel === "email" ? "" : " btn-ghost"}`}
                  type="button"
                  aria-pressed={bindChannel === "email"}
                  onClick={() => {
                    setBindChannel("email");
                    setBindSubject("");
                  }}
                >
                  邮箱
                </button>
                <button
                  className={`btn btn-sm${bindChannel === "phone" ? "" : " btn-ghost"}`}
                  type="button"
                  aria-pressed={bindChannel === "phone"}
                  onClick={() => {
                    setBindChannel("phone");
                    setBindSubject("");
                  }}
                >
                  手机号
                </button>
              </div>
              <div className="study-fields">
                <label className="field">
                  <span className="label">
                    {bindChannel === "email" ? "学员邮箱" : "学员手机号"}
                  </span>
                  <input
                    className="input"
                    type={bindChannel === "email" ? "email" : "tel"}
                    value={bindSubject}
                    onChange={(event) => setBindSubject(event.target.value)}
                    placeholder={
                      bindChannel === "email" ? "student@example.com" : "13800138000"
                    }
                  />
                </label>
              </div>
              <div className="study-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={bindStudent}
                  disabled={busy || bindSubject.trim().length < 3}
                >
                  {busy ? "绑定中…" : "绑定学员"}
                </button>
              </div>
            </details>

            {parentTarget && (
              <div className="study-next" aria-label="绑定家长">
                <div>
                  <span className="tag">
                    绑定家长 · {parentTarget.name ?? "学生"}
                  </span>
                  <div className="content-actions" role="group" aria-label="家长联系方式">
                    <button
                      className={`btn btn-sm${parentChannel === "email" ? "" : " btn-ghost"}`}
                      type="button"
                      aria-pressed={parentChannel === "email"}
                      onClick={() => {
                        setParentChannel("email");
                        setParentSubject("");
                      }}
                    >
                      邮箱
                    </button>
                    <button
                      className={`btn btn-sm${parentChannel === "phone" ? "" : " btn-ghost"}`}
                      type="button"
                      aria-pressed={parentChannel === "phone"}
                      onClick={() => {
                        setParentChannel("phone");
                        setParentSubject("");
                      }}
                    >
                      手机号
                    </button>
                  </div>
                  <div className="study-fields">
                    <label className="field">
                      <span className="label">
                        {parentChannel === "email" ? "家长邮箱" : "家长手机号"}
                      </span>
                      <input
                        className="input"
                        type={parentChannel === "email" ? "email" : "tel"}
                        value={parentSubject}
                        onChange={(event) => setParentSubject(event.target.value)}
                        placeholder={
                          parentChannel === "email"
                            ? "parent@example.com"
                            : "13800138000"
                        }
                      />
                    </label>
                  </div>
                  <div className="study-actions">
                    <button
                      className="btn"
                      type="button"
                      onClick={inviteParent}
                      disabled={busy || parentSubject.trim().length < 3}
                    >
                      {busy ? "生成中…" : "生成家长绑定链接"}
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => {
                        setParentTarget(null);
                        setParentInvite(null);
                        setParentPending([]);
                      }}
                    >
                      取消
                    </button>
                  </div>

                  {parentInvite && (
                    <p className="study-note">
                      一次性链接（仅显示一次）：<code>{parentInvite.acceptPath}</code>
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={copyParentLink}
                        style={{ marginLeft: 8 }}
                      >
                        复制链接
                      </button>
                      <br />
                      {parentInvite.mailDelivered
                        ? "已发送邮件给家长，家长登录后确认即可生效。"
                        : "请把链接发给家长，家长登录后确认即可生效。"}
                    </p>
                  )}

                  {parentPending.length > 0 && (
                    <ul className="version-list">
                      {parentPending.map((item) => (
                        <li className="version-item" key={item.id}>
                          <div className="version-head">
                            <strong>{item.email ?? item.phone ?? "未填写"}</strong>
                            <span className="candidate-meta">
                              待接受 · 有效期至{" "}
                              {formatAssignmentDate(item.expiresAt)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        <aside className="study-side">
          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="cap" size={15} />
                </span>
                任课教师
              </h2>
              <span className="tag">{detail.teachers.length} 人</span>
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
            <details className="study-details" open>
              <summary>添加教师</summary>
              <div className="study-fields">
                <label className="field">
                  <span className="label">教师邮箱（已注册）</span>
                  <input
                    className="input"
                    type="email"
                    value={teacherEmail}
                    onChange={(event) => setTeacherEmail(event.target.value)}
                  />
                </label>
              </div>
              <div className="study-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={addTeacher}
                  disabled={busy || !teacherEmail.trim()}
                >
                  {busy ? "添加中…" : "添加教师"}
                </button>
              </div>
            </details>
          </section>

          <p className="study-note">
            激活码仅展示一次，请当场交给学生；家长绑定由机构发起，家长登录后确认才生效。
            学情分析、作业与批改在教师端完成。
          </p>
        </aside>
      </div>
    </div>
  );
}
