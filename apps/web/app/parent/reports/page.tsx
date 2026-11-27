"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Student = {
  linkId: string;
  studentUserId: string;
  orgId: string;
  studentName: string | null;
  relation: string;
  consentVersion: string;
  grantedAt: string | null;
};

type WeeklyPayload = {
  weekStart: string;
  weekEnd: string;
  attempts: number;
  correct: number;
  correctRate: number | null;
  activeDays: number;
  topImproved: Array<{ kpId: string; delta: number }>;
  topDeclined: Array<{ kpId: string; delta: number }>;
  weakKps: Array<{ kpId: string; score: number | null; evidenceState: string }>;
  note: string;
};

type StudentReport = {
  student: { id: string; name: string | null };
  report: {
    id: string;
    periodStart: string;
    periodEnd: string;
    payload: WeeklyPayload;
    payloadVersion: string;
  } | null;
  message: string | null;
};

type Me = { activeOrgId: string; role: string };

type Kp = { id: string; name: string };

type ParentSummary = {
  headline: string;
  masteredCount: number;
  weakKps: Array<{
    kpId: string;
    name: string;
    chapter: string | null;
    score: number | null;
    masteryState: string;
    attempts: number;
    correct: number;
  }>;
  remaining: {
    reliable: boolean;
    minMinutes: number | null;
    maxMinutes: number | null;
    basis: string;
  };
  thisWeek: {
    attempts: number;
    correct: number;
    activeDays: number;
    hintsUsed: number;
    completedTasks: number;
  };
  lastWeek: {
    attempts: number;
    correct: number;
    activeDays: number;
    hintsUsed: number;
    completedTasks: number;
  };
  comparison: {
    hasBaseline: boolean;
    attemptsDelta: number | null;
    correctRateDelta: number | null;
    hintsDelta: number | null;
    activeDaysDelta: number | null;
    completedTasksDelta: number | null;
  };
  alerts: string[];
  review: { dueCount: number; needsHelpCount: number };
};

type ParentDiagnosis = {
  diagnosis: {
    id: string;
    statusLabel: string;
    summary: string | null;
    createdAt: string;
    target: { id: string; name: string } | null;
    root: { id: string; name: string } | null;
    probeKps: Array<{ id: string; name: string }>;
    evidence: Array<{
      attemptId: string;
      questionStem: string;
      result: string;
      hintLevel: number;
      occurredAt: string;
    }>;
    coverage: { depthReached: number; note: string };
  } | null;
  message: string | null;
};

function hoursLabel(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Math.round(minutes / 30) / 2} 小时`;
}

function signed(value: number | null): string {
  if (value === null) return "—";
  return value > 0 ? `+${value}` : String(value);
}

export default function ParentReportsPage() {
  const router = useRouter();
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [weekStart, setWeekStart] = useState("");
  const [ready, setReady] = useState(false);
  const [reports, setReports] = useState<Record<string, StudentReport | null>>({});
  const [summaries, setSummaries] = useState<Record<string, ParentSummary | null>>({});
  const [diagnoses, setDiagnoses] = useState<Record<string, ParentDiagnosis | null>>({});
  const [me, setMe] = useState<Me | null>(null);
  const [kps, setKps] = useState<Kp[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [meData, studentData] = await Promise.all([
      api<Me>("/api/me"),
      api<{ students: Student[] }>("/api/parent/students"),
    ]);
    setMe(meData);
    setStudents(studentData.students);

    const visible = studentData.students.filter(
      (student) => student.orgId === meData.activeOrgId,
    );
    const weeklySuffix = weekStart
      ? `?weekStart=${encodeURIComponent(weekStart)}`
      : "";
    const entries = await Promise.all(
      visible.map(async (student) => {
        const [data, summary, diagnosis] = await Promise.all([
          api<StudentReport>(
            `/api/parent/students/${student.studentUserId}/weekly${weeklySuffix}`,
          ).catch(() => null),
          api<ParentSummary>(
            `/api/parent/students/${student.studentUserId}/summary`,
          ).catch(() => null),
          api<ParentDiagnosis>(
            `/api/parent/students/${student.studentUserId}/diagnoses/latest`,
          ).catch(() => null),
        ]);
        return [student.studentUserId, { data, summary, diagnosis }] as const;
      }),
    );
    setReports(
      Object.fromEntries(entries.map(([id, value]) => [id, value.data])),
    );
    setSummaries(
      Object.fromEntries(entries.map(([id, value]) => [id, value.summary])),
    );
    setDiagnoses(
      Object.fromEntries(entries.map(([id, value]) => [id, value.diagnosis])),
    );

    const ids = [
      ...new Set(
        entries.flatMap(([, value]) =>
          value.data?.report
            ? [
                ...value.data.report.payload.weakKps.map((item) => item.kpId),
                ...value.data.report.payload.topImproved.map((item) => item.kpId),
                ...value.data.report.payload.topDeclined.map((item) => item.kpId),
              ]
            : [],
        ),
      ),
    ];
    if (ids.length > 0) {
      const kpData = await api<{ knowledgePoints: Kp[] }>(
        `/api/knowledge-points?ids=${encodeURIComponent(ids.join(","))}`,
      ).catch(() => ({ knowledgePoints: [] as Kp[] }));
      setKps(kpData.knowledgePoints);
    }
  }, [weekStart]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setSelectedStudentId(params.get("studentId") ?? "");
    setWeekStart(params.get("weekStart") ?? "");
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    setLoading(true);
    setError(null);
    load()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载家长周报失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ready, load]);

  async function switchTo(orgId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/workspaces/switch", {
        method: "POST",
        body: JSON.stringify({ orgId }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换工作区失败");
    } finally {
      setBusy(false);
    }
  }

  const nameById = useMemo(() => new Map(kps.map((kp) => [kp.id, kp.name])), [kps]);
  const visibleStudents = useMemo(
    () =>
      selectedStudentId
        ? students.filter((student) => student.studentUserId === selectedStudentId)
        : students,
    [selectedStudentId, students],
  );

  function syncUrl(studentId: string, week: string) {
    const params = new URLSearchParams();
    if (studentId) params.set("studentId", studentId);
    if (week) params.set("weekStart", week);
    const suffix = params.toString() ? `?${params.toString()}` : "";
    router.replace(`/parent/reports${suffix}`);
  }

  return (
    <div>
      <PageHeader
        eyebrow="家长端 · 成长报告"
        title="家长周报"
        lede="只展示已经明确授权的学生。孩子在「家长授权」中撤回后，这里会立即失去访问权限。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/parent">
          返回家长首页
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/parent/children">
          孩子与授权
        </Link>
      </PageActions>

      {students.length > 0 && (
        <div className="content-form">
          <label className="field">
            <span className="label">孩子</span>
            <select
              className="input"
              value={selectedStudentId}
              onChange={(event) => {
                const next = event.target.value;
                setSelectedStudentId(next);
                syncUrl(next, weekStart);
              }}
            >
              <option value="">全部孩子</option>
              {students.map((student) => (
                <option value={student.studentUserId} key={student.linkId}>
                  {student.studentName ?? "学生账号"}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">周起始日</span>
            <input
              className="input"
              type="date"
              value={weekStart}
              onChange={(event) => {
                const next = event.target.value;
                setWeekStart(next);
                syncUrl(selectedStudentId, next);
              }}
            />
          </label>
        </div>
      )}

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在加载已授权学生…" lines={3} />
      ) : students.length === 0 ? (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">还没有授权学生</h2>
          </div>
          <p className="hint">
            请让孩子登录学习空间，在「家长授权」中创建邀请；你接受邀请后，这里会出现孩子的学习周报。
          </p>
        </section>
      ) : visibleStudents.length === 0 ? (
        <p className="hint">没有找到对应的孩子，请确认授权是否仍然有效。</p>
      ) : (
        visibleStudents.map((student) => {
          const inWorkspace = me?.activeOrgId === student.orgId;
          const report = reports[student.studentUserId] ?? null;
          const summary = summaries[student.studentUserId] ?? null;
          const diagnosis = diagnoses[student.studentUserId] ?? null;
          return (
            <section className="sheet sheet-spaced" key={student.linkId}>
              <div className="sheet-head">
                <h2 className="sheet-title">
                  {student.studentName ?? "学生账号"}
                </h2>
                <span className="tag tag-green">已授权</span>
              </div>
              <p className="candidate-meta">
                关系 {student.relation} · 同意版本 {student.consentVersion}
              </p>

              {!inWorkspace ? (
                <>
                  <p className="hint">
                    家长周报按学生所在工作区隔离。切换到该学生的工作区后才能读取。
                  </p>
                  <div className="content-actions">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => switchTo(student.orgId)}
                      disabled={busy}
                    >
                      切换到该学生工作区
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="content-actions">
                    <a
                      className="btn btn-ghost btn-sm"
                      href={`/api/parent/students/${student.studentUserId}/export`}
                      download
                    >
                      导出学习数据
                    </a>
                  </div>
                  {summary ? (
                    <>
                      <p className="parent-headline">{summary.headline}</p>
                      <p className="hint">
                        暂定掌握 {summary.masteredCount} 个知识点 · 今日待复习{" "}
                        {summary.review.dueCount} 个
                      </p>

                      <h3 className="content-subtitle">卡在哪</h3>
                      {summary.weakKps.length === 0 ? (
                        <p className="hint">当前没有足够证据判断薄弱点。</p>
                      ) : (
                        <ul className="version-list">
                          {summary.weakKps.slice(0, 2).map((item) => (
                            <li className="version-item" key={item.kpId}>
                              <div className="version-head">
                                <strong>{item.name}</strong>
                                <span className="candidate-meta">
                                  {item.masteryState}
                                </span>
                              </div>
                              <p className="hint">
                                {item.chapter ?? "未分章"} · 已有 {item.attempts}{" "}
                                条作答证据，答对 {item.correct} 条
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}

                      <h3 className="content-subtitle">还差多少</h3>
                      {summary.remaining.reliable ? (
                        <>
                          <p>
                            预计还需 {hoursLabel(summary.remaining.minMinutes)}—
                            {hoursLabel(summary.remaining.maxMinutes)}，约分{" "}
                            {Math.max(
                              1,
                              Math.ceil((summary.remaining.maxMinutes ?? 60) / 60),
                            )}{" "}
                            次完成。
                          </p>
                          <p className="hint">{summary.remaining.basis}</p>
                        </>
                      ) : (
                        <p className="hint">{summary.remaining.basis}</p>
                      )}

                      <h3 className="content-subtitle">本周进展</h3>
                      <p>
                        完成任务 {summary.thisWeek.completedTasks} 个 / 上周{" "}
                        {summary.lastWeek.completedTasks} 个；提示使用{" "}
                        {summary.thisWeek.hintsUsed} 次（上周{" "}
                        {summary.lastWeek.hintsUsed} 次）。
                      </p>
                      <p className="hint">
                        {summary.comparison.hasBaseline
                          ? `较上周：作答 ${signed(summary.comparison.attemptsDelta)} 次，完成任务 ${signed(summary.comparison.completedTasksDelta)} 个，提示使用 ${signed(summary.comparison.hintsDelta)} 次。`
                          : "上周没有可对比数据，暂不显示变化。"}
                      </p>

                      <h3 className="content-subtitle">异常提醒</h3>
                      {summary.alerts.length === 0 ? (
                        <p className="hint">暂无需要人工介入的异常。</p>
                      ) : (
                        <ul className="version-list">
                          {summary.alerts.map((alert) => (
                            <li className="version-item" key={alert}>
                              {alert}
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : (
                    <p className="hint">摘要加载失败，可稍后重试。</p>
                  )}

                  <h3 className="content-subtitle">诊断报告</h3>
                  {diagnosis?.diagnosis ? (
                    <>
                      <p>
                        <strong>{diagnosis.diagnosis.statusLabel}</strong>
                        {diagnosis.diagnosis.target
                          ? ` · 目标：${diagnosis.diagnosis.target.name}`
                          : ""}
                        {diagnosis.diagnosis.root
                          ? ` → 根因：${diagnosis.diagnosis.root.name}`
                          : ""}
                      </p>
                      {diagnosis.diagnosis.summary ? (
                        <p className="hint">{diagnosis.diagnosis.summary}</p>
                      ) : null}
                      <p className="hint">{diagnosis.diagnosis.coverage.note}</p>
                      {diagnosis.diagnosis.evidence.length === 0 ? (
                        <p className="hint">本次诊断还没有可展开的作答证据。</p>
                      ) : (
                        <ul className="version-list">
                          {diagnosis.diagnosis.evidence.slice(0, 3).map((item) => (
                            <li className="version-item" key={item.attemptId}>
                              <strong>
                                {item.questionStem}
                                {item.questionStem.length >= 80 ? "…" : ""}
                              </strong>
                              <p className="hint">
                                {item.result} · 使用提示 {item.hintLevel} 级 ·{" "}
                                {new Date(item.occurredAt).toLocaleString("zh-CN")}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : (
                    <p className="hint">
                      {diagnosis?.message ?? "该学生还没有诊断记录。"}
                    </p>
                  )}

                  <h3 className="content-subtitle">周报明细</h3>
                  {report?.report ? (
                    <>
                      <p className="hint">
                        {report.report.periodStart} ~ {report.report.periodEnd} · 作答{" "}
                        {report.report.payload.attempts} 次 · 正确率{" "}
                        {report.report.payload.correctRate === null
                          ? "暂无"
                          : `${Math.round(report.report.payload.correctRate * 100)}%`}{" "}
                        · 活跃 {report.report.payload.activeDays} 天
                      </p>
                      <h3 className="content-subtitle">薄弱知识点</h3>
                      {report.report.payload.weakKps.length === 0 ? (
                        <p className="hint">本周没有足够证据判断薄弱点。</p>
                      ) : (
                        <ul className="version-list">
                          {report.report.payload.weakKps.map((item) => (
                            <li className="version-item" key={item.kpId}>
                              <div className="version-head">
                                <strong>{nameById.get(item.kpId) ?? item.kpId}</strong>
                                <span className="candidate-meta">
                                  {item.score === null
                                    ? item.evidenceState
                                    : `${Math.round(item.score * 100)}%`}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="hint">{report.report.payload.note}</p>
                    </>
                  ) : (
                    <p className="hint">
                      {report?.message ??
                        "该学生本周还没有生成周报。学生打开一次「每周报告」后即可查看。"}
                    </p>
                  )}
                </>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
