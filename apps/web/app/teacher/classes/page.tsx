"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { SUBJECTS, subjectName } from "@/lib/subjects";

type Me = { role: string; activeOrgId: string };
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

export default function TeacherClassesPage() {
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [name, setName] = useState("");
  const [grade, setGrade] = useState(7);
  const [subjectId, setSubjectId] = useState("math");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [meData, classData] = await Promise.all([
        api<Me>("/api/me"),
        api<{ classes: ClassView[] }>("/api/classes"),
      ]);
      setMe(meData);
      setClasses(classData.classes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createClass() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await api<{ class: ClassView }>("/api/classes", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), grade, subjectId }),
      });
      setName("");
      setStatus(`已创建班级「${result.class.name}」，你已加入为本班教师`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建班级失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载班级…" lines={4} />;

  const canCreate = me ? ["owner", "admin"].includes(me.role) : false;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 班级"
        title="我的班级"
        lede="进入班级查看学情、管理学生与教师，或继续布置作业。"
        actions={<span className="tag">{classes.length} 个班级</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          返回教师台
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

      {canCreate && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">创建班级</h2>
            <span className="sheet-note">创建后你自动成为本班教师</span>
          </div>
          <div className="content-form">
            <label className="field">
              <span className="label">班级名称</span>
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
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
                value={subjectId}
                onChange={(event) => setSubjectId(event.target.value)}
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
                disabled={busy || !name.trim()}
              >
                {busy ? "创建中…" : "创建班级"}
              </button>
            </div>
          </div>
          {me && !canCreate && (
            <p className="hint">只有机构管理员可以创建班级。</p>
          )}
        </section>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">班级列表</h2>
          <span className="sheet-note">按年级排序</span>
        </div>
        {classes.length === 0 ? (
          <EmptyState
            title="还没有班级"
            description="创建班级后可以邀请学生、布置作业并查看班级学情。"
          />
        ) : (
          <ul className="content-list">
            {classes.map((item) => (
              <li key={item.id}>
                <Link className="content-list-item" href={`/teacher/classes/${item.id}`}>
                  <span>{item.name}</span>
                  <span className="candidate-meta">
                    {item.grade} 年级 · {subjectName(item.subjectId ?? "math")}
                    {item.academicYear ? ` · ${item.academicYear}` : ""}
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
