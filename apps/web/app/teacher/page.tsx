"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { PortalBanner } from "@/components/portal-banner";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { SUBJECTS, subjectName } from "@/lib/subjects";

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
  createdAt: string;
};

type Member = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
  joinedAt: string;
};

type Assignment = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  description: string | null;
  status: string;
  dueAt: string | null;
  createdAt: string;
  questionCount: number;
};

type Submission = {
  id: string;
  studentId: string;
  studentName: string | null;
  status: string;
  score: number | null;
  scoreMax: number;
  submittedAt: string | null;
  gradedAt: string | null;
  feedback: string | null;
};

type AssignmentDetail = {
  assignment: Assignment;
  questions: Array<{ id: string; stem: string; type: string; difficulty: number }>;
  submissions: Submission[] | null;
};

type Kp = { id: string; name: string; chapter: string | null };
type InviteResult = {
  studentId: string;
  name: string;
  studentCode: string;
  activationCode: string;
  activationExpiresAt: string;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  closed: "已关闭",
  submitted: "已提交",
  graded: "已批改",
};

const ROLE_LABEL: Record<string, string> = {
  owner: "所有者",
  admin: "管理员",
  teacher: "教师",
  student: "学生",
  assistant: "助教",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TeacherPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [kps, setKps] = useState<Kp[]>([]);
  const [detail, setDetail] = useState<{ klass: ClassView; members: Member[] } | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [assignmentDetail, setAssignmentDetail] = useState<AssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [className, setClassName] = useState("");
  const [grade, setGrade] = useState(7);
  const [classSubjectId, setClassSubjectId] = useState("math");
  const [studentName, setStudentName] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [teacherEmail, setTeacherEmail] = useState("");
  const [invite, setInvite] = useState<InviteResult | null>(null);
  const [assignmentTitle, setAssignmentTitle] = useState("");
  const [assignmentSubjectId, setAssignmentSubjectId] = useState("math");
  const [kpId, setKpId] = useState("");
  const [questionCount, setQuestionCount] = useState(5);
  const [gradingId, setGradingId] = useState<string | null>(null);
  const [gradeScore, setGradeScore] = useState("90");
  const [gradeFeedback, setGradeFeedback] = useState("");

  const loadMe = useCallback(async () => {
    const data = await api<Me>("/api/me");
    setMe(data);
  }, []);

  const loadClasses = useCallback(async () => {
    const data = await api<{ classes: ClassView[] }>("/api/classes");
    setClasses(data.classes);
  }, []);

  const loadClass = useCallback(async (classId: string) => {
    const [classData, assignmentData] = await Promise.all([
      api<{ klass: ClassView; members: Member[] }>(`/api/classes/${classId}`),
      api<{ assignments: Assignment[] }>(`/api/classes/${classId}/assignments`),
    ]);
    setDetail(classData);
    setAssignments(assignmentData.assignments);
    setAssignmentDetail(null);
    setGradingId(null);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await loadMe();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载账号失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [loadMe]);

  const activeWorkspace = me?.workspaces.find((item) => item.id === me.activeOrgId);
  const isInstitution =
    activeWorkspace?.type === "school" || activeWorkspace?.type === "training";

  const loadKps = useCallback(async (subject: string) => {
    const query =
      subject === "math"
        ? "/api/knowledge-points?subject=math&source=taxonomy&grade=7&semester=上"
        : `/api/knowledge-points?subject=${encodeURIComponent(subject)}&source=imported`;
    const data = await api<{ knowledgePoints: Kp[] }>(query);
    setKps(data.knowledgePoints);
    setKpId(data.knowledgePoints[0]?.id ?? "");
  }, []);

  useEffect(() => {
    if (!isInstitution) return;
    void loadClasses().catch((err) => {
      setError(err instanceof Error ? err.message : "加载教学数据失败");
    });
  }, [isInstitution, loadClasses]);

  useEffect(() => {
    if (!isInstitution) return;
    void loadKps(assignmentSubjectId).catch((err) => {
      setError(err instanceof Error ? err.message : "加载知识点失败");
    });
  }, [isInstitution, assignmentSubjectId, loadKps]);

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
      setStatus(`已创建机构「${result.org.name}」并切换为当前工作区`);
      setOrgName("");
      setOrgSlug("");
      await loadMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建机构失败");
    } finally {
      setBusy(false);
    }
  }

  async function createClass() {
    if (!className.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await api<{ class: ClassView }>("/api/classes", {
        method: "POST",
        body: JSON.stringify({
          name: className.trim(),
          grade,
          subjectId: classSubjectId,
        }),
      });
      setClassName("");
      await loadClasses();
      await loadClass(result.class.id);
      setStatus(`已创建班级「${result.class.name}」，你已加入为本班教师`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建班级失败");
    } finally {
      setBusy(false);
    }
  }

  async function inviteStudent() {
    if (!detail || !studentName.trim() || !studentCode.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ student: InviteResult }>(
        `/api/classes/${detail.klass.id}/students`,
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
      await loadClass(detail.klass.id);
      setStatus("已生成学号与一次性激活码，请交给学生");
    } catch (err) {
      setError(err instanceof Error ? err.message : "邀请学生失败");
    } finally {
      setBusy(false);
    }
  }

  async function reissueActivation(studentId: string) {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ student: InviteResult }>(
        `/api/classes/${detail.klass.id}/students/${studentId}/reactivate`,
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
    if (!detail || !teacherEmail.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/classes/${detail.klass.id}/teachers`, {
        method: "POST",
        body: JSON.stringify({ email: teacherEmail.trim() }),
      });
      setTeacherEmail("");
      await loadClass(detail.klass.id);
      setStatus("已添加教师");
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加教师失败");
    } finally {
      setBusy(false);
    }
  }

  async function createAssignment() {
    if (!detail || !assignmentTitle.trim() || !kpId) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api("/api/assignments", {
        method: "POST",
        body: JSON.stringify({
          classId: detail.klass.id,
          title: assignmentTitle.trim(),
          knowledgePointId: kpId,
          questionCount,
        }),
      });
      setAssignmentTitle("");
      await loadClass(detail.klass.id);
      setStatus("作业草稿已创建，检查题目后发布");
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建作业失败");
    } finally {
      setBusy(false);
    }
  }

  async function publishAssignment(assignmentId: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/assignments/${assignmentId}/publish`, { method: "POST" });
      if (detail) await loadClass(detail.klass.id);
      setStatus("作业已发布，学生可以看到并提交");
    } catch (err) {
      setError(err instanceof Error ? err.message : "发布作业失败");
    } finally {
      setBusy(false);
    }
  }

  async function openAssignment(assignmentId: string) {
    setError(null);
    setGradingId(null);
    try {
      const data = await api<AssignmentDetail>(`/api/assignments/${assignmentId}`);
      setAssignmentDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载作业失败");
    }
  }

  async function saveGrade(submissionId: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/submissions/${submissionId}/grade`, {
        method: "POST",
        body: JSON.stringify({
          score: Number(gradeScore),
          feedback: gradeFeedback.trim() || undefined,
        }),
      });
      setGradingId(null);
      setGradeFeedback("");
      if (assignmentDetail) await openAssignment(assignmentDetail.assignment.id);
      setStatus("批改已保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "批改失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingState label="正在加载教师工作台…" lines={4} />;
  }

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 教学空间"
        title="教师工作台"
        lede="建班、邀请学生、布置作业并批改。学生可用学号 + 激活码进入机构空间，不强制手机号或邮箱。"
        actions={
          activeWorkspace ? <span className="tag">{activeWorkspace.name}</span> : undefined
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
            ? "先看班级整体掌握度，再决定讲什么、练什么；作业发布后自动判分，批改只处理需要人判断的部分。"
            : "个人空间可以继续自学；创建机构工作区后，才能建班、邀请学生、布置作业并查看班级学情。"
        }
        stats={
          isInstitution
            ? [
                { value: classes.length, label: "任教班级" },
                { value: assignments.length, label: "作业" },
                { value: kps.length, label: "可布置知识点" },
              ]
            : undefined
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/">
          <Icon name="home" size={15} />
          返回首页
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/assignments">
          <Icon name="clipboard" size={15} />
          学生作业页
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/audit">
          <Icon name="shield" size={15} />
          审计日志
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {invite && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title has-icon">
              <span className="title-icon">
                <Icon name="shield" size={16} />
              </span>
              学生激活信息
            </h2>
            <span className="tag tag-green">仅显示一次</span>
          </div>
          <p className="hint">
            学校编码 {activeWorkspace?.slug ?? "—"} · 学号 {invite.studentCode} · 激活码{" "}
            <strong>{invite.activationCode}</strong>
          </p>
          <p className="hint">
            激活码有效期至 {formatDate(invite.activationExpiresAt)}
            ；学生在“学号登录”页输入学校 slug、学号、激活码和初始密码。
          </p>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => setInvite(null)}>
            我已记录
          </button>
        </section>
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
                创建并切换
              </button>
            </div>
          </div>
        </section>
      )}

      {isInstitution && (
        <>
          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon">
                  <Icon name="users" size={16} />
                </span>
                班级
              </h2>
              <span className="sheet-note">{classes.length} 个</span>
            </div>

            {classes.length === 0 ? (
              <p className="hint">还没有班级，先创建一个。</p>
            ) : (
              <ul className="content-list">
                {classes.map((item) => (
                  <li key={item.id}>
                    <button
                      className={`content-list-item${detail?.klass.id === item.id ? " is-active" : ""}`}
                      type="button"
                      onClick={() => void loadClass(item.id)}
                    >
                      <span>
                        {item.name} · {item.grade} 年级 ·{" "}
                        {subjectName(item.subjectId ?? "math")}
                      </span>
                      <span className="candidate-meta">
                        班级码 {item.joinCode ?? "—"}
                      </span>
                    </button>
                    <Link
                      className="btn btn-ghost btn-sm"
                      href={`/teacher/classes/${item.id}`}
                    >
                      学情
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            <div className="content-form">
              <label className="field">
                <span className="label">新班级名称</span>
                <input
                  className="input"
                  value={className}
                  onChange={(event) => setClassName(event.target.value)}
                  placeholder="例如：七（1）班"
                />
              </label>
              <label className="field">
                <span className="label">年级</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={12}
                  value={grade}
                  onChange={(event) => setGrade(Number(event.target.value))}
                />
              </label>
              <label className="field">
                <span className="label">学科</span>
                <select
                  className="input"
                  value={classSubjectId}
                  onChange={(event) => setClassSubjectId(event.target.value)}
                >
                  {SUBJECTS.map((subject) => (
                    <option value={subject.id} key={subject.id}>
                      {subject.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="content-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={createClass}
                  disabled={busy || !className.trim()}
                >
                  创建班级
                </button>
              </div>
            </div>
            {me && !["owner", "admin"].includes(me.role) && (
              <p className="hint">只有机构管理员可以创建班级和添加教师。</p>
            )}
          </section>

          {detail && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon">
                    <Icon name="users" size={16} />
                  </span>
                  {detail.klass.name}
                </h2>
                <span className="tag">{detail.klass.grade} 年级</span>
              </div>
              <p className="hint">
                班级码 {detail.klass.joinCode ?? "—"} · 成员 {detail.members.length} 人
              </p>

              <h3 className="content-subtitle has-icon">
                <span className="title-icon is-sm">
                  <Icon name="users" size={14} />
                </span>
                成员
              </h3>
              {detail.members.length === 0 ? (
                <p className="hint">还没有成员。</p>
              ) : (
                <ul className="version-list">
                  {detail.members.map((member) => (
                    <li className="version-item" key={member.userId}>
                      <div className="version-head">
                        <strong>{member.name ?? member.userId.slice(0, 8)}</strong>
                        <span className="candidate-meta">
                          {ROLE_LABEL[member.role] ?? member.role}
                          {member.email ? ` · ${member.email}` : ""}
                        </span>
                      </div>
                      {member.role === "student" && (
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => void reissueActivation(member.userId)}
                          disabled={busy}
                        >
                          重发激活码
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <h3 className="content-subtitle has-icon">
                <span className="title-icon is-sm">
                  <Icon name="cap" size={14} />
                </span>
                邀请学生
              </h3>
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
                    生成激活码
                  </button>
                </div>
              </div>

              <h3 className="content-subtitle has-icon">
                <span className="title-icon is-sm">
                  <Icon name="user" size={14} />
                </span>
                添加教师
              </h3>
              <div className="content-form">
                <label className="field">
                  <span className="label">教师邮箱（已注册）</span>
                  <input
                    className="input"
                    type="email"
                    value={teacherEmail}
                    onChange={(event) => setTeacherEmail(event.target.value)}
                    placeholder="teacher@example.com"
                  />
                </label>
                <div className="content-actions">
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={addTeacher}
                    disabled={busy || !teacherEmail.trim()}
                  >
                    加入本班
                  </button>
                </div>
              </div>
            </section>
          )}

          {detail && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon">
                    <Icon name="clipboard" size={16} />
                  </span>
                  作业
                </h2>
                <span className="sheet-note">{assignments.length} 份</span>
              </div>

              {assignments.length === 0 ? (
                <p className="hint">还没有作业。</p>
              ) : (
                <ul className="content-list">
                  {assignments.map((item) => (
                    <li key={item.id}>
                      <button
                        className={`content-list-item${assignmentDetail?.assignment.id === item.id ? " is-active" : ""}`}
                        type="button"
                        onClick={() => void openAssignment(item.id)}
                      >
                        <span>{item.title}</span>
                        <span className="candidate-meta">
                          {STATUS_LABEL[item.status] ?? item.status} · {item.questionCount} 题
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="content-form">
                <label className="field">
                  <span className="label">作业标题</span>
                  <input
                    className="input"
                    value={assignmentTitle}
                    onChange={(event) => setAssignmentTitle(event.target.value)}
                    placeholder="例如：有理数加法巩固"
                  />
                </label>
                <label className="field">
                  <span className="label">学科</span>
                  <select
                    className="input"
                    value={assignmentSubjectId}
                    onChange={(event) =>
                      setAssignmentSubjectId(event.target.value)
                    }
                  >
                    {SUBJECTS.map((subject) => (
                      <option value={subject.id} key={subject.id}>
                        {subject.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="label">知识点</span>
                  <select
                    className="input"
                    value={kpId}
                    onChange={(event) => setKpId(event.target.value)}
                  >
                    {kps.map((kp) => (
                      <option value={kp.id} key={kp.id}>
                        {kp.chapter ? `${kp.chapter} · ` : ""}
                        {kp.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="label">题目数</span>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={20}
                    value={questionCount}
                    onChange={(event) => setQuestionCount(Number(event.target.value))}
                  />
                </label>
                <div className="content-actions">
                  <button
                    className="btn"
                    type="button"
                    onClick={createAssignment}
                    disabled={busy || !assignmentTitle.trim() || !kpId}
                  >
                    创建草稿
                  </button>
                </div>
              </div>
            </section>
          )}

          {assignmentDetail && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon">
                    <Icon name="clipboard" size={16} />
                  </span>
                  {assignmentDetail.assignment.title}
                </h2>
                <span className="tag">
                  {STATUS_LABEL[assignmentDetail.assignment.status] ??
                    assignmentDetail.assignment.status}
                </span>
              </div>
              <p className="hint">
                {assignmentDetail.assignment.className ?? ""} ·{" "}
                {assignmentDetail.questions.length} 题 · 创建于{" "}
                {formatDate(assignmentDetail.assignment.createdAt)}
              </p>

              {assignmentDetail.assignment.status === "draft" && (
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => void publishAssignment(assignmentDetail.assignment.id)}
                  disabled={busy}
                >
                  发布作业
                </button>
              )}

              <h3 className="content-subtitle has-icon">
                <span className="title-icon is-sm">
                  <Icon name="book" size={14} />
                </span>
                题目
              </h3>
              <ol className="version-list">
                {assignmentDetail.questions.map((question) => (
                  <li className="version-item" key={question.id}>
                    <div className="version-head">
                      <strong>{question.stem.slice(0, 60)}</strong>
                      <span className="candidate-meta">
                        {question.type} · 难度 {question.difficulty}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>

              <h3 className="content-subtitle has-icon">
                <span className="title-icon is-sm">
                  <Icon name="check" size={14} />
                </span>
                提交与批改
              </h3>
              {!assignmentDetail.submissions || assignmentDetail.submissions.length === 0 ? (
                <p className="hint">还没有学生提交。</p>
              ) : (
                <ul className="version-list">
                  {assignmentDetail.submissions.map((submission) => (
                    <li className="version-item" key={submission.id}>
                      <div className="version-head">
                        <strong>{submission.studentName ?? "学生"}</strong>
                        <span className="candidate-meta">
                          {STATUS_LABEL[submission.status] ?? submission.status} ·{" "}
                          {submission.score ?? "—"}/{submission.scoreMax} · 提交于{" "}
                          {formatDate(submission.submittedAt)}
                        </span>
                      </div>
                      {submission.feedback && (
                        <p className="version-text">评语：{submission.feedback}</p>
                      )}
                      {gradingId === submission.id ? (
                        <div className="content-form">
                          <label className="field">
                            <span className="label">分数</span>
                            <input
                              className="input"
                              type="number"
                              min={0}
                              max={submission.scoreMax}
                              value={gradeScore}
                              onChange={(event) => setGradeScore(event.target.value)}
                            />
                          </label>
                          <label className="field">
                            <span className="label">评语</span>
                            <input
                              className="input"
                              value={gradeFeedback}
                              onChange={(event) => setGradeFeedback(event.target.value)}
                            />
                          </label>
                          <div className="content-actions">
                            <button
                              className="btn btn-sm"
                              type="button"
                              onClick={() => void saveGrade(submission.id)}
                              disabled={busy}
                            >
                              保存批改
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              type="button"
                              onClick={() => setGradingId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => {
                            setGradingId(submission.id);
                            setGradeScore(String(submission.score ?? 90));
                            setGradeFeedback(submission.feedback ?? "");
                          }}
                        >
                          批改
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
