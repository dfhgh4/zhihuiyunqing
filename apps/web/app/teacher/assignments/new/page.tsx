"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
};

type Kp = { id: string; name: string; chapter: string | null };

export default function NewAssignmentPage() {
  const router = useRouter();
  const [classes, setClasses] = useState<ClassView[]>([]);
  const [kps, setKps] = useState<Kp[]>([]);
  const [classId, setClassId] = useState("");
  const [title, setTitle] = useState("");
  const [kpId, setKpId] = useState("");
  const [questionCount, setQuestionCount] = useState(5);
  const [dueAt, setDueAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadClasses = useCallback(async () => {
    const data = await api<{ classes: ClassView[] }>("/api/classes");
    setClasses(data.classes);
    const requested = new URLSearchParams(window.location.search).get("classId");
    const initial = data.classes.find((item) => item.id === requested) ?? data.classes[0];
    setClassId(initial?.id ?? "");
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await loadClasses();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载班级失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [loadClasses]);

  const selectedClass = classes.find((item) => item.id === classId);
  const subjectId = selectedClass?.subjectId ?? "math";

  useEffect(() => {
    if (!classId) return;
    let active = true;
    const query =
      subjectId === "math"
        ? "/api/knowledge-points?subject=math&source=taxonomy&grade=7&semester=上"
        : `/api/knowledge-points?subject=${encodeURIComponent(subjectId)}&source=imported`;
    api<{ knowledgePoints: Kp[] }>(query)
      .then((data) => {
        if (!active) return;
        setKps(data.knowledgePoints);
        setKpId((current) =>
          data.knowledgePoints.some((item) => item.id === current)
            ? current
            : (data.knowledgePoints[0]?.id ?? ""),
        );
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载知识点失败");
      });
    return () => {
      active = false;
    };
  }, [classId, subjectId]);

  async function create() {
    if (!classId || !title.trim() || !kpId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ assignment: { id: string } }>("/api/assignments", {
        method: "POST",
        body: JSON.stringify({
          classId,
          title: title.trim(),
          knowledgePointId: kpId,
          questionCount,
          dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
        }),
      });
      router.push(`/teacher/assignments/${result.assignment.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建作业失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载班级与知识点…" lines={4} />;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 布置作业"
        title="新建作业"
        lede="按知识点自动组卷，创建后先保存为草稿，检查无误再发布。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher/assignments">
          返回作业列表
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">作业信息</h2>
          <span className="sheet-note">发布前不会下发学生</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">班级</span>
            <select
              className="input"
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
            >
              {classes.length === 0 ? <option value="">还没有班级</option> : null}
              {classes.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">作业标题</span>
            <input
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：有理数加法巩固"
            />
          </label>
          <label className="field">
            <span className="label">知识点</span>
            <select
              className="input"
              value={kpId}
              onChange={(event) => setKpId(event.target.value)}
            >
              {kps.length === 0 ? <option value="">暂无可布置知识点</option> : null}
              {kps.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                  {item.chapter ? ` · ${item.chapter}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">题目数量</span>
            <input
              className="input"
              type="number"
              min={1}
              max={20}
              value={questionCount}
              onChange={(event) => setQuestionCount(Number(event.target.value))}
            />
          </label>
          <label className="field">
            <span className="label">截止时间（可选）</span>
            <input
              className="input"
              type="datetime-local"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={create}
              disabled={busy || !classId || !title.trim() || !kpId}
            >
              {busy ? "创建中…" : "创建作业草稿"}
            </button>
          </div>
        </div>
        {classes.length === 0 && (
          <p className="hint">
            当前没有可布置作业的班级。请先在班级页面创建班级，或联系机构管理员分配班级。
          </p>
        )}
      </section>
    </div>
  );
}
