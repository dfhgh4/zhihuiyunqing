"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { DataRow } from "@/components/data-row";
import { EmptyState } from "@/components/empty-state";
import { MasteryBar } from "@/components/mastery-bar";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { gradeLabel } from "@/lib/grades";
import { subjectName } from "@/lib/subjects";

type Kp = {
  id: string;
  name: string;
  subjectId?: string;
  chapter: string | null;
  domain: string | null;
};
type PathItem = {
  id: string;
  knowledgePointId: string;
  orderIndex: number;
  reason: string | null;
  status: string;
  questionSnapshot: string[];
};
type PathResponse = {
  path: {
    id: string;
    targetKpId: string;
    graphVersion: string | null;
    algorithmVersion: string | null;
  } | null;
  items: PathItem[];
  names: Record<string, string>;
  reason: string;
};
type MasteryRow = {
  knowledgePointId: string;
  score: number | null;
  evidenceState: string;
  attempts: number;
};

export default function PathPage() {
  const [kps, setKps] = useState<Kp[]>([]);
  const [gradeLevel, setGradeLevel] = useState<number | null>(null);
  const [subjectId, setSubjectId] = useState("math");
  const [targetKpId, setTargetKpId] = useState("");
  const [path, setPath] = useState<PathResponse | null>(null);
  const [mastery, setMastery] = useState<MasteryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingKps, setLoadingKps] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadKps = useCallback(async () => {
    setLoadingKps(true);
    setError(null);
    try {
      const params = new URLSearchParams(window.location.search);
      const target = params.get("target");
      const explicitSubject = params.get("subject");

      let targetKp: Kp | null = null;
      if (target) {
        const extra = await api<{ knowledgePoints: Kp[] }>(
          `/api/knowledge-points?ids=${encodeURIComponent(target)}`,
        ).catch(() => ({ knowledgePoints: [] }));
        targetKp = extra.knowledgePoints[0] ?? null;
      }

      // 诊断页只带 target 时，按目标知识点反推学科，避免把其他学科误标成数学。
      const subject = explicitSubject ?? targetKp?.subjectId ?? "math";
      setSubjectId(subject);

      const me = await api<{ user: { gradeLevel: number | null } }>("/api/me").catch(
        () => null,
      );
      const grade = me?.user.gradeLevel ?? null;
      setGradeLevel(grade);

      const gradeParam = grade ?? 7;
      const query =
        subject === "math"
          ? `/api/knowledge-points?subject=math&source=taxonomy&grade=${gradeParam}`
          : `/api/knowledge-points?subject=${encodeURIComponent(subject)}&source=imported${
              grade ? `&grade=${grade}` : ""
            }`;
      const data = await api<{ knowledgePoints: Kp[] }>(query);

      let list = data.knowledgePoints;
      if (targetKp && !list.some((kp) => kp.id === targetKp.id)) {
        list = [targetKp, ...list];
      }

      setKps(list);
      if (target) {
        setTargetKpId(target);
      } else if (list[0]) {
        setTargetKpId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载知识点失败");
    } finally {
      setLoadingKps(false);
    }
  }, []);

  useEffect(() => {
    void loadKps();
  }, [loadKps]);

  const kpById = useMemo(() => new Map(kps.map((kp) => [kp.id, kp])), [kps]);
  const masteryByKp = useMemo(
    () => new Map(mastery.map((row) => [row.knowledgePointId, row])),
    [mastery],
  );

  const groups = useMemo(() => {
    const map = new Map<string, Kp[]>();
    for (const kp of kps) {
      const chapter = kp.chapter ?? "未分章";
      const bucket = map.get(chapter) ?? [];
      bucket.push(kp);
      map.set(chapter, bucket);
    }
    return [...map.entries()];
  }, [kps]);

  async function buildPath() {
    if (!targetKpId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<PathResponse>("/api/learning-path", {
        method: "POST",
        body: JSON.stringify({ targetKpId, maxItems: 10 }),
      });
      setPath(result);

      const ids = result.items.map((item) => item.knowledgePointId);
      if (ids.length > 0) {
        const masteryData = await api<{ mastery: MasteryRow[] }>(
          `/api/mastery?kpIds=${encodeURIComponent(ids.join(","))}`,
        );
        setMastery(masteryData.mastery);
      } else {
        setMastery([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成路径失败");
    } finally {
      setBusy(false);
    }
  }

  const targetName = kpById.get(targetKpId)?.name ?? targetKpId;

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">学习路径</h1>
          <p className="study-lede">
            选择目标知识点，系统按先修闭包生成路径。已掌握且证据足够的节点跳过；掌握度未知的节点先做校准。
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{subjectName(subjectId)}</span>
          {gradeLabel(gradeLevel) ? (
            <span className="tag">{gradeLabel(gradeLevel)}</span>
          ) : null}
          <span className="tag">先修闭包 · 最多 10 项</span>
        </div>
      </header>

      <div className="study-toolbar">
        <Link className="study-link" href="/practice">
          返回题库
        </Link>
      </div>

      {error && (
        <ErrorState
          message={error}
          onRetry={path ? buildPath : loadKps}
        />
      )}

      {!error &&
        (loadingKps ? (
          <LoadingState label="正在加载知识点…" lines={3} />
        ) : (
          <div className="toolbar">
            <div className="field">
              <label className="label" htmlFor="target">
                目标知识点
              </label>
              <select
                className="input"
                id="target"
                value={targetKpId}
                onChange={(event) => setTargetKpId(event.target.value)}
              >
                {groups.map(([chapter, items]) => (
                  <optgroup label={chapter} key={chapter}>
                    {items.map((kp) => (
                      <option value={kp.id} key={kp.id}>
                        {kp.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <button
              className="btn"
              onClick={buildPath}
              disabled={busy || !targetKpId}
              type="button"
            >
              {busy ? (path ? "加载详情…" : "生成中…") : "生成路径"}
            </button>
            <Link className="btn btn-ghost" href="/onboarding">
              先做校准
            </Link>
          </div>
        ))}

      {!path && !busy && !error && !loadingKps && (
        <section className="panel study-panel" style={{ marginTop: 16 }}>
          <EmptyState
            title="还没有生成路径"
            description="选一个目标知识点，系统会沿先修链找出需要补的节点，并把目标放在最后。"
          />
        </section>
      )}

      {path && (
        <div className="study-grid" style={{ marginTop: 16 }}>
          <div className="today-main">
            <p className="study-note" style={{ marginTop: 0, marginBottom: 14 }}>
              {path.reason}
            </p>

            {path.items.length === 0 ? (
              <section className="panel study-panel">
                <EmptyState
                  title="没有需要补的先修节点"
                  description="目标知识点已经掌握，建议直接做拓展题；如果证据不足，先做校准。"
                  action={
                    <Link
                      className="btn btn-ghost"
                      href={`/practice/${targetKpId}`}
                    >
                      去练习目标知识点
                    </Link>
                  }
                />
              </section>
            ) : (
              <section className="path-thread" aria-label="学习路径节点">
                <h2 className="sr-only">路径节点</h2>
                {path.items.map((item, index) => {
                  const kp = kpById.get(item.knowledgePointId);
                  const row = masteryByKp.get(item.knowledgePointId);
                  const score = row?.score ?? null;
                  const isTarget =
                    item.knowledgePointId === path.path?.targetKpId;
                  return (
                    <article
                      className={`thread-item${isTarget ? " is-target" : ""}`}
                      key={item.id}
                    >
                      <span className="thread-marker">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="thread-body">
                        <h3 className="thread-title">
                          {path.names[item.knowledgePointId] ??
                            kp?.name ??
                            item.knowledgePointId}
                        </h3>
                        <p className="thread-reason">{item.reason}</p>

                        {row && <MasteryBar value={score} />}

                        <div className="thread-actions">
                          <Link
                            className="btn btn-ghost btn-sm"
                            href={`/practice/${item.knowledgePointId}`}
                          >
                            去练习
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}
          </div>

          <aside className="study-side">
            <section className="panel study-panel" aria-label="路径摘要">
              <div className="panel-head">
                <h2 className="panel-title">路径摘要</h2>
                <span className="tag">拓扑序</span>
              </div>
              <DataRow label="目标" value={targetName} />
              <DataRow label="节点数" value={path.items.length} />
              <DataRow label="图谱版本" value={path.path?.graphVersion ?? "—"} />
              <DataRow
                label="算法版本"
                value={path.path?.algorithmVersion ?? "—"}
              />

              <div className="legend">
                <div className="legend-item">
                  <span className="legend-mark" />
                  待学习节点
                </div>
                <div className="legend-item">
                  <span className="legend-mark is-gap" />
                  目标节点
                </div>
                <div className="legend-item">
                  <span className="legend-mark is-done" />
                  掌握度 ≥ 0.75 且证据足够，自动跳过
                </div>
              </div>
            </section>

            <p className="study-note">
              路径按拓扑序生成；年级和学期只用于同层排序，不会破坏先修依赖。
            </p>
            {subjectId !== "math" && (
              <p className="study-note">
                当前学科使用覆盖表顺序生成的规则先修边（soft），非教研确认。
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
