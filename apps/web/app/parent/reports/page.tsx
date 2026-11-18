"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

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

export default function ParentReportsPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [reports, setReports] = useState<Record<string, StudentReport | null>>({});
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
    const entries = await Promise.all(
      visible.map(async (student) => {
        const data = await api<StudentReport>(
          `/api/parent/students/${student.studentUserId}/weekly`,
        ).catch(() => null);
        return [student.studentUserId, data] as const;
      }),
    );
    setReports(Object.fromEntries(entries));

    const ids = [
      ...new Set(
        entries.flatMap(([, data]) =>
          data?.report
            ? [
                ...data.report.payload.weakKps.map((item) => item.kpId),
                ...data.report.payload.topImproved.map((item) => item.kpId),
                ...data.report.payload.topDeclined.map((item) => item.kpId),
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
  }, []);

  useEffect(() => {
    let active = true;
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
  }, [load]);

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

  return (
    <div>
      <PageHeader
        title="家长周报"
        lede="只展示已经明确授权的学生。学生在「家长授权」中撤回后，这里会立即失去访问权限。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/guardian">
          管理家长授权
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在加载已授权学生…" lines={3} />
      ) : students.length === 0 ? (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">还没有授权学生</h2>
          </div>
          <p className="hint">
            请让家长用学生账号登录，在「家长授权」中创建邀请；家长接受后这里会出现学生周报。
          </p>
        </section>
      ) : (
        students.map((student) => {
          const inWorkspace = me?.activeOrgId === student.orgId;
          const report = reports[student.studentUserId] ?? null;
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
              ) : report?.report ? (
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
                  {report?.message ?? "该学生本周还没有生成周报。学生打开一次「每周报告」后即可查看。"}
                </p>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
