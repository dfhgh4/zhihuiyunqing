"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/icons";
import { api } from "@/lib/client-api";

type Me = {
  user: { name: string | null };
  activeOrgId: string;
  role: string;
  workspaces: Array<{ id: string; name: string; type: string; role: string }>;
};

type Student = {
  linkId: string;
  studentUserId: string;
  orgId: string;
  studentName: string | null;
  relation: string;
  consentVersion: string;
  grantedAt: string | null;
};

type Summary = {
  student: { id: string; name: string | null };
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
  remaining: { reliable: boolean; minMinutes: number | null; maxMinutes: number | null };
  thisWeek: {
    attempts: number;
    correct: number;
    activeDays: number;
    hintsUsed: number;
    completedTasks: number;
  };
  comparison: {
    attemptsDelta: number | null;
    correctRateDelta: number | null;
    activeDaysDelta: number | null;
  };
  alerts: string[];
  review: { dueCount: number; needsHelpCount: number };
};

function percent(attempts: number, correct: number): string {
  if (attempts <= 0) return "—";
  return `${Math.round((correct / attempts) * 100)}%`;
}

function deltaLabel(value: number | null, suffix = ""): string {
  if (value === null) return "暂无对比";
  if (value === 0) return `持平${suffix}`;
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

export default function ParentHomePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  const load = useCallback(async () => {
    const [meData, studentData] = await Promise.all([
      api<Me>("/api/me"),
      api<{ students: Student[] }>("/api/parent/students"),
    ]);
    setMe(meData);
    setStudents(studentData.students);
    setSelectedId((current) => {
      if (current && studentData.students.some((item) => item.studentUserId === current)) {
        return current;
      }
      return studentData.students[0]?.studentUserId ?? null;
    });
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载家长首页失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [load]);

  const selected = students.find((item) => item.studentUserId === selectedId) ?? null;
  const inWorkspace = Boolean(selected && me && selected.orgId === me.activeOrgId);

  useEffect(() => {
    if (!selected || !inWorkspace) {
      setSummary(null);
      return;
    }
    let active = true;
    api<Summary>(`/api/parent/students/${selected.studentUserId}/summary`)
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch(() => {
        if (active) setSummary(null);
      });
    return () => {
      active = false;
    };
  }, [selected, inWorkspace]);

  async function switchWorkspace(orgId: string) {
    setSwitching(true);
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
      setSwitching(false);
    }
  }

  const childName = selected?.studentName ?? "孩子";

  return (
    <div>
      <section className="portal-hero">
        <div>
          <div className="portal-hero-title-row">
            <span className="portal-hero-icon" aria-hidden="true">
              <Icon name="heart" size={24} />
            </span>
            <div>
              <p className="portal-hero-eyebrow">家长端 · 陪伴成长</p>
              <h1>家长中心</h1>
            </div>
          </div>
          <p>
            只展示已经明确授权的孩子数据。先看习惯和趋势，再谈分数；
            发现需要陪伴的信号，比排名更重要。
          </p>
        </div>
        <div className="portal-hero-side">
          <Link className="btn" href="/parent/reports">
            查看学习报告
            <Icon name="arrow-right" size={15} />
          </Link>
        </div>
      </section>

      {error && (
        <div className="state-error" role="alert">
          <p>{error}</p>
        </div>
      )}

      {loading ? (
        <section className="panel">
          <p className="hint">正在加载孩子信息…</p>
        </section>
      ) : students.length === 0 ? (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title has-icon">
              <span className="title-icon">
                <Icon name="users" size={16} />
              </span>
              还没有绑定孩子
            </h2>
            <span className="tag">需要孩子授权</span>
          </div>
          <p className="hint">
            家长端不做「后台监控」。绑定需要孩子主动同意，数据边界清晰、可随时撤回。
          </p>
          <ol className="task-list" style={{ marginTop: 16 }}>
            <li className="task-item">
              <span className="task-check">
                <Icon name="cap" size={17} />
              </span>
              <div className="task-main">
                <strong>孩子登录学习空间</strong>
                <span>用学号或邮箱登录后，进入「家长授权」。</span>
              </div>
            </li>
            <li className="task-item">
              <span className="task-check">
                <Icon name="clipboard" size={17} />
              </span>
              <div className="task-main">
                <strong>创建家长邀请</strong>
                <span>填写家长邮箱，生成一次性邀请链接。</span>
              </div>
            </li>
            <li className="task-item">
              <span className="task-check">
                <Icon name="shield" size={17} />
              </span>
              <div className="task-main">
                <strong>家长接受邀请</strong>
                <span>打开邀请链接并完成手机号或邮箱验证。</span>
              </div>
            </li>
          </ol>
          <div className="content-actions">
            <Link className="btn btn-ghost btn-sm" href="/student">
              先去学员端
              <Icon name="arrow-right" size={14} />
            </Link>
          </div>
        </section>
      ) : (
        <>
          {students.length > 1 && (
            <div className="child-list" aria-label="选择孩子">
              {students.map((student) => (
                <button
                  className={`child-chip${
                    student.studentUserId === selectedId ? " is-active" : ""
                  }`}
                  key={student.linkId}
                  type="button"
                  onClick={() => setSelectedId(student.studentUserId)}
                >
                  {student.studentName ?? "学生账号"} · {student.relation}
                </button>
              ))}
            </div>
          )}

          {selected && !inWorkspace ? (
            <section className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title">{childName} 的学习数据</h2>
                <span className="tag">需要切换工作区</span>
              </div>
              <p className="hint">
                家长报告按孩子所在的工作区隔离。切换到对应工作区后即可查看，
                不会影响孩子在其他机构的数据。
              </p>
              <div className="content-actions">
                <button
                  className="btn"
                  type="button"
                  disabled={switching}
                  onClick={() => switchWorkspace(selected.orgId)}
                >
                  {switching ? "切换中…" : "切换到孩子的工作区"}
                </button>
              </div>
            </section>
          ) : (
            <div className="dash-grid">
              <section className="sheet">
                <div className="sheet-head">
                  <h2 className="sheet-title has-icon">
                    <span className="title-icon">
                      <Icon name="chart" size={16} />
                    </span>
                    {childName} 最近怎么样
                  </h2>
                  <span className="tag tag-green">已授权</span>
                </div>

                {summary ? (
                  <>
                    <p className="parent-headline">{summary.headline}</p>
                    <p className="hint">
                      暂定掌握 {summary.masteredCount} 个知识点 · 今日待复习{" "}
                      {summary.review.dueCount} 个
                      {summary.review.needsHelpCount > 0
                        ? ` · ${summary.review.needsHelpCount} 个需要陪伴`
                        : ""}
                    </p>

                    <div className="stat-grid" style={{ marginTop: 18 }}>
                      <div className="stat-card">
                        <div className="stat-value">{summary.thisWeek.attempts}</div>
                        <div className="stat-label has-icon">
                          <Icon name="clipboard" size={13} />
                          本周答题
                        </div>
                        <div className="stat-note">
                          {deltaLabel(summary.comparison.attemptsDelta, " 次")}
                        </div>
                      </div>
                      <div className="stat-card">
                        <div className="stat-value">
                          {percent(summary.thisWeek.attempts, summary.thisWeek.correct)}
                        </div>
                        <div className="stat-label has-icon">
                          <Icon name="target" size={13} />
                          本周正确率
                        </div>
                        <div className="stat-note">
                          {summary.comparison.correctRateDelta === null
                            ? "暂无对比"
                            : `${Math.round(
                                summary.comparison.correctRateDelta * 100,
                              )}%`}
                        </div>
                      </div>
                      <div className="stat-card">
                        <div className="stat-value">{summary.thisWeek.activeDays}</div>
                        <div className="stat-label has-icon">
                          <Icon name="calendar" size={13} />
                          学习天数
                        </div>
                        <div className="stat-note">
                          {deltaLabel(summary.comparison.activeDaysDelta, " 天")}
                        </div>
                      </div>
                      <div className="stat-card">
                        <div className="stat-value">{summary.thisWeek.hintsUsed}</div>
                        <div className="stat-label has-icon">
                          <Icon name="lightbulb" size={13} />
                          使用提示
                        </div>
                        <div className="stat-note">提示后正确不计独立正确</div>
                      </div>
                    </div>

                    {summary.alerts.length > 0 && (
                      <>
                        <h3 className="content-subtitle has-icon">
                          <span className="title-icon is-sm">
                            <Icon name="alert" size={14} />
                          </span>
                          需要你留意
                        </h3>
                        <ul className="alert-list">
                          {summary.alerts.slice(0, 4).map((alert) => (
                            <li key={alert}>{alert}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                ) : (
                  <p className="hint">还没有足够的学习证据生成摘要。</p>
                )}

                <div className="content-actions">
                  <Link
                    className="btn btn-sm"
                    href={
                      selected
                        ? `/parent/reports?studentId=${selected.studentUserId}`
                        : "/parent/reports"
                    }
                  >
                    查看完整报告
                  </Link>
                  {selected && (
                    <a
                      className="btn btn-ghost btn-sm"
                      href={`/api/parent/students/${selected.studentUserId}/export`}
                      download
                    >
                      导出学习数据
                    </a>
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h2 className="panel-title has-icon">
                    <span className="title-icon is-sm">
                      <Icon name="target" size={15} />
                    </span>
                    卡在哪
                  </h2>
                  <span className="tag">按证据排序</span>
                </div>
                {summary && summary.weakKps.length > 0 ? (
                  <ul className="task-list">
                    {summary.weakKps.slice(0, 4).map((item) => (
                      <li className="task-item" key={item.kpId}>
                        <span className="task-check">
                          <Icon name="target" size={17} />
                        </span>
                        <div className="task-main">
                          <strong>{item.name}</strong>
                          <span>
                            {item.chapter ?? "未分章"} · 已作答 {item.attempts} 次
                          </span>
                        </div>
                        <span className="task-side">{item.masteryState}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint">当前没有足够证据判断薄弱点。</p>
                )}
                <p className="hint hint-spaced">
                  家长端只读，不提供排名与分数对比；如需更多细节，请与孩子和老师沟通。
                </p>
              </section>
            </div>
          )}
        </>
      )}

      <section className="tip-grid" aria-label="陪伴建议">
        <article className="tip-card">
          <span className="tip-icon">
            <Icon name="heart" size={20} />
          </span>
          <strong>先问感受，再看数据</strong>
          <p>一次练习说明不了什么，先听孩子说说哪道题最不甘心，再一起看报告。</p>
        </article>
        <article className="tip-card is-amber">
          <span className="tip-icon">
            <Icon name="message" size={20} />
          </span>
          <strong>和老师对齐一个问题</strong>
          <p>把家长端看到的薄弱点告诉老师，请老师帮忙确认下一步该补什么。</p>
        </article>
        <article className="tip-card is-green">
          <span className="tip-icon">
            <Icon name="clock" size={20} />
          </span>
          <strong>固定一个 20 分钟的学习时段</strong>
          <p>稳定的小节奏比临时加量更容易坚持，也更接近真实的学习进步。</p>
        </article>
      </section>
    </div>
  );
}
