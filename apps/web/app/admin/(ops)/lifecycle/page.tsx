"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type ClassView = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
  academicYear: string | null;
  status: string;
};

type Member = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
};

type AdminMember = {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
};

export default function LifecyclePage() {
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [users, setUsers] = useState<AdminMember[]>([]);
  const [fromClassId, setFromClassId] = useState("");
  const [toClassId, setToClassId] = useState("");
  const [toGrade, setToGrade] = useState(8);
  const [toAcademicYear, setToAcademicYear] = useState("");
  const [studentId, setStudentId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [successorId, setSuccessorId] = useState("");
  const [result, setResult] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [classData, userData] = await Promise.all([
        api<{ classes: ClassView[] }>("/api/classes"),
        api<{ users: AdminMember[] }>("/api/admin/users"),
      ]);
      setClasses(classData.classes);
      setUsers(userData.users);
      if (!fromClassId && classData.classes[0]) setFromClassId(classData.classes[0].id);
      if (!toClassId && classData.classes[1]) setToClassId(classData.classes[1].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载生命周期数据失败");
    } finally {
      setLoading(false);
    }
  }, [fromClassId, toClassId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!fromClassId) return;
    void api<{ members: Member[] }>(`/api/classes/${fromClassId}`)
      .then((data) => {
        setMembers(data.members);
        setStudentId(data.members[0]?.userId ?? "");
      })
      .catch(() => setMembers([]));
  }, [fromClassId]);

  async function run(path: string, body: Record<string, unknown>, apply: boolean) {
    if (apply && !window.confirm("确认执行真实变更？建议先 dry-run 查看差异。")) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data = await api(path, {
        method: "POST",
        body: JSON.stringify({ ...body, apply }),
      });
      setResult(data);
      if (apply) await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "执行失败");
    } finally {
      setBusy(false);
    }
  }

  const teachers = users.filter((user) => user.role === "teacher" || user.role === "admin" || user.role === "owner");

  return (
    <div>
      <PageHeader
        title="学校生命周期"
        lede="升班、转班、教师离职交接。所有操作先 dry-run，确认差异后再 apply；执行后原班级归档。"
        actions={<span className="tag">{classes.length} 个班级</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构后台
        </Link>
      </PageActions>

      {loading && <LoadingState label="正在加载班级…" lines={5} />}
      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {!loading && (
        <>
          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">升班</h2>
              <span className="sheet-note">整班迁移到新年级，原班级归档</span>
            </div>
            <div className="content-form">
              <label className="field">
                <span className="label">原班级</span>
                <select
                  className="input"
                  value={fromClassId}
                  onChange={(event) => setFromClassId(event.target.value)}
                >
                  {classes.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.grade} 年级
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">目标年级</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={12}
                  value={toGrade}
                  onChange={(event) => setToGrade(Number(event.target.value))}
                />
              </label>
              <label className="field">
                <span className="label">学年（可选）</span>
                <input
                  className="input"
                  value={toAcademicYear}
                  onChange={(event) => setToAcademicYear(event.target.value)}
                  placeholder="例如：2026-2027"
                />
              </label>
              <div className="content-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={busy || !fromClassId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/promote",
                      {
                        fromClassId,
                        toGrade,
                        toAcademicYear: toAcademicYear || undefined,
                      },
                      false,
                    )
                  }
                >
                  Dry-run
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy || !fromClassId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/promote",
                      {
                        fromClassId,
                        toGrade,
                        toAcademicYear: toAcademicYear || undefined,
                      },
                      true,
                    )
                  }
                >
                  执行升班
                </button>
              </div>
            </div>
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">转班</h2>
              <span className="sheet-note">保留历史学习记录</span>
            </div>
            <div className="content-form">
              <label className="field">
                <span className="label">学生</span>
                <select
                  className="input"
                  value={studentId}
                  onChange={(event) => setStudentId(event.target.value)}
                >
                  {members
                    .filter((member) => member.role === "student")
                    .map((member) => (
                      <option value={member.userId} key={member.userId}>
                        {member.name ?? member.userId}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                <span className="label">目标班级</span>
                <select
                  className="input"
                  value={toClassId}
                  onChange={(event) => setToClassId(event.target.value)}
                >
                  {classes
                    .filter((item) => item.id !== fromClassId)
                    .map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.name} · {item.grade} 年级
                      </option>
                    ))}
                </select>
              </label>
              <div className="content-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={busy || !studentId || !toClassId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/transfer",
                      { studentId, fromClassId, toClassId },
                      false,
                    )
                  }
                >
                  Dry-run
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy || !studentId || !toClassId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/transfer",
                      { studentId, fromClassId, toClassId },
                      true,
                    )
                  }
                >
                  执行转班
                </button>
              </div>
            </div>
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">教师离职交接</h2>
              <span className="sheet-note">任教班级转给继任教师，原教师停用</span>
            </div>
            <div className="content-form">
              <label className="field">
                <span className="label">离职教师</span>
                <select
                  className="input"
                  value={teacherId}
                  onChange={(event) => setTeacherId(event.target.value)}
                >
                  <option value="">选择教师</option>
                  {teachers.map((user) => (
                    <option value={user.id} key={user.id}>
                      {user.name ?? user.email ?? user.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">继任教师</span>
                <select
                  className="input"
                  value={successorId}
                  onChange={(event) => setSuccessorId(event.target.value)}
                >
                  <option value="">选择继任教师</option>
                  {teachers
                    .filter((user) => user.id !== teacherId)
                    .map((user) => (
                      <option value={user.id} key={user.id}>
                        {user.name ?? user.email ?? user.id}
                      </option>
                    ))}
                </select>
              </label>
              <div className="content-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={busy || !teacherId || !successorId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/offboard-teacher",
                      { teacherId, successorId },
                      false,
                    )
                  }
                >
                  Dry-run
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy || !teacherId || !successorId}
                  onClick={() =>
                    void run(
                      "/api/admin/lifecycle/offboard-teacher",
                      { teacherId, successorId },
                      true,
                    )
                  }
                >
                  执行交接
                </button>
              </div>
            </div>
          </section>

          {result && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title">执行结果</h2>
              </div>
              <pre className="answer-block">{JSON.stringify(result, null, 2)}</pre>
            </section>
          )}
        </>
      )}
    </div>
  );
}
