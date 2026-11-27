"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import type { AdminClassOverview } from "@/lib/admin-class-service";
import { api } from "@/lib/client-api";
import { SUBJECTS, subjectName } from "@/lib/subjects";

export default function AdminClassesPage() {
  const [data, setData] = useState<AdminClassOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [grade, setGrade] = useState(7);
  const [subjectId, setSubjectId] = useState("math");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api<AdminClassOverview>("/api/admin/classes"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级总览失败");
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
      await api("/api/classes", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          grade,
          subjectId,
        }),
      });
      setName("");
      setStatus("班级已创建；可到教师工作台邀请学生、分配教师。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建班级失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载班级总览…" lines={5} />;
  if (error) {
    return (
      <div>
        <PageHeader eyebrow="机构端 · 班级管理" title="班级管理" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!data) return null;

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 班级管理"
        title="班级管理"
        lede="按机构查看全部班级的教师、学生与作业规模；进入班级详情可邀请学生、分配教师，学情分析仍由教师端查看。"
        actions={<span className="tag">{data.overview.classes} 个班级</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          教师工作台
        </Link>
        <a className="btn btn-ghost btn-sm" href="/api/admin/org-report?format=csv">
          导出机构报表
        </a>
      </PageActions>

      <section className="metric-strip" aria-label="班级总览">
        <div className="metric">
          <div className="metric-value">{data.overview.classes}</div>
          <div className="metric-label">班级</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.overview.teachers}</div>
          <div className="metric-label">教师/助教</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.overview.students}</div>
          <div className="metric-label">学生</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.overview.assignments}</div>
          <div className="metric-label">作业</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="users" size={15} />
            </span>
            全部班级
          </h2>
          <span className="sheet-note">按年级排序</span>
        </div>
        {data.classes.length === 0 ? (
          <EmptyState
            as="h3"
            title="还没有班级"
            description="先在下方创建第一个班级，再进入班级详情邀请学生和分配教师。"
          />
        ) : (
          <ul className="version-list">
            {data.classes.map((item) => (
              <li className="version-item" key={item.id}>
                <div className="version-head">
                  <strong>{item.name}</strong>
                  <span className="tag">
                    {item.grade} 年级 · {subjectName(item.subjectId ?? "math")}
                  </span>
                </div>
                <p className="candidate-meta">
                  班级码 {item.joinCode ?? "—"} · 教师 {item.teachers}
                  {item.assistants > 0 ? ` + 助教 ${item.assistants}` : ""} · 学生{" "}
                  {item.students} · 作业 {item.assignments}
                </p>
                <div className="content-actions">
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/teacher/classes/${item.id}`}
                  >
                    查看学情
                  </Link>
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/admin/classes/${item.id}`}
                  >
                    班级详情
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="clipboard" size={15} />
            </span>
            新建班级
          </h2>
          <span className="sheet-note">创建后自动成为本班教师</span>
        </div>
        {status && (
          <p className="hint" role="status">
            {status}
          </p>
        )}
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
      </section>
    </div>
  );
}
