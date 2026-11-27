"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/icons";
import { api } from "@/lib/client-api";

type Me = {
  user: { name: string | null };
  role: string;
};

type WeeklyPayload = {
  weekStart: string;
  weekEnd: string;
  attempts: number;
  correct: number;
  correctRate: number | null;
  activeDays: number;
  note: string;
};

type MasteryRow = {
  knowledgePointId: string;
  score: number | null;
  evidenceState: string;
  attempts: number;
  correct: number;
};

type Assignment = {
  id: string;
  className: string | null;
  title: string;
  status: string;
  dueAt: string | null;
  submissionId: string | null;
  submissionStatus: string | null;
};

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function formatDate(value: string | null): string {
  if (!value) return "未设置截止时间";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function percent(value: number | null): string {
  if (value === null) return "—";
  return `${Math.round(value * 100)}%`;
}

function HeroArt() {
  return (
    <svg viewBox="0 0 320 240" role="img" aria-label="打开的书本与成长星星">
      <circle cx="242" cy="52" r="34" fill="rgba(255,255,255,0.16)" />
      <circle cx="62" cy="188" r="22" fill="rgba(255,255,255,0.12)" />
      <rect
        x="54"
        y="58"
        width="212"
        height="132"
        rx="18"
        fill="rgba(255,255,255,0.14)"
      />
      <path
        d="M78 172V92c0-4 3-7 7-7h50c8 0 14 3 19 9v82c-5-6-11-9-19-9H85c-4 0-7-2-7-4Z"
        fill="rgba(255,255,255,0.92)"
      />
      <path
        d="M242 172V92c0-4-3-7-7-7h-50c-8 0-14 3-19 9v82c5-6 11-9 19-9h50c4 0 7-2 7-4Z"
        fill="rgba(255,255,255,0.78)"
      />
      <path
        d="M160 94v82"
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M96 106h38M96 122h30M186 106h38M186 122h30"
        stroke="rgba(47,107,255,0.35)"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="m252 118 4.6 10.4 10.4 4.6-10.4 4.6L252 148l-4.6-10.4L237 133l10.4-4.6z"
        fill="#ffe08a"
      />
      <path
        d="m76 46 3.4 7.6L87 57l-7.6 3.4L76 68l-3.4-7.6L65 57l7.6-3.4z"
        fill="rgba(255,255,255,0.85)"
      />
      <path
        d="M56 26c18 22 42 32 70 30"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="2 9"
        fill="none"
      />
    </svg>
  );
}

export default function StudentHomePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [weekly, setWeekly] = useState<WeeklyPayload | null>(null);
  const [masteryRows, setMasteryRows] = useState<MasteryRow[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [meResult, weeklyResult, masteryResult, assignmentResult] =
        await Promise.allSettled([
          api<Me>("/api/me"),
          api<{ payload: WeeklyPayload }>("/api/reports/weekly"),
          api<{ mastery: MasteryRow[] }>("/api/mastery"),
          api<{ assignments: Assignment[] }>("/api/student/assignments"),
        ]);

      if (!active) return;
      if (meResult.status === "fulfilled") setMe(meResult.value);
      if (weeklyResult.status === "fulfilled") setWeekly(weeklyResult.value.payload);
      if (masteryResult.status === "fulfilled") {
        setMasteryRows(masteryResult.value.mastery);
      }
      if (assignmentResult.status === "fulfilled") {
        setAssignments(assignmentResult.value.assignments);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const stats = useMemo(() => {
    const scored = masteryRows.filter((row) => row.score !== null);
    const mastered = scored.filter((row) => (row.score ?? 0) >= 0.8).length;
    const weak = scored.filter((row) => (row.score ?? 0) < 0.6).length;
    return {
      mastered,
      weak,
      tracked: scored.length,
    };
  }, [masteryRows]);

  const pendingAssignments = useMemo(
    () =>
      assignments.filter(
        (item) => item.status === "published" && !item.submissionId,
      ),
    [assignments],
  );

  const name = me?.user.name?.trim() || "同学";
  const activeDays = weekly?.activeDays ?? 0;
  const goalProgress = Math.min(100, Math.round((activeDays / 5) * 100));

  return (
    <div>
      <section className="dash-hero">
        <div>
          <span className="hero-greeting">
            <Icon name="spark" size={14} />
            {greeting()}，{name}
          </span>
          <h1 className="hero-title">
            今天也把「不会」，
            <br />
            变成下一步。
          </h1>
          <p className="hero-lede">
            先判分，再沿先修链找到真正卡住的那一步；证据不足时先补测，不猜根因。
          </p>
          <div className="hero-actions">
            <Link className="btn" href="/diagnosis">
              开始诊断
              <Icon name="arrow-right" size={16} />
            </Link>
            <Link className="btn btn-ghost" href="/onboarding">
              做 5 道校准题
            </Link>
          </div>
          <div className="hero-stats">
            <div className="hero-stat">
              <strong>{loading ? "—" : weekly?.attempts ?? 0}</strong>
              <span>本周答题</span>
            </div>
            <div className="hero-stat">
              <strong>{loading ? "—" : percent(weekly?.correctRate ?? null)}</strong>
              <span>本周正确率</span>
            </div>
            <div className="hero-stat">
              <strong>{loading ? "—" : activeDays}</strong>
              <span>本周学习天数</span>
            </div>
            <div className="hero-stat">
              <strong>{loading ? "—" : stats.mastered}</strong>
              <span>暂定掌握知识点</span>
            </div>
          </div>
        </div>
        <div className="hero-visual">
          <HeroArt />
        </div>
      </section>

      <div className="section-head">
        <h2 className="section-title has-icon">
          <span className="title-icon is-sm">
            <Icon name="compass" size={15} />
          </span>
          从哪里开始
        </h2>
        <span className="hint">按你的节奏选择</span>
      </div>

      <div className="quick-grid">
        <Link className="quick-card" href="/diagnosis">
          <span className="quick-icon">
            <Icon name="target" size={22} />
          </span>
          <strong>单元诊断</strong>
          <span>一次 6-12 题，锁定最可能卡住的一步。</span>
          <span className="quick-arrow">
            <Icon name="arrow-right" size={16} />
          </span>
        </Link>
        <Link className="quick-card is-violet" href="/path">
          <span className="quick-icon">
            <Icon name="route" size={22} />
          </span>
          <strong>学习路径</strong>
          <span>沿先修链补齐缺的那一步，而不是重复刷题。</span>
          <span className="quick-arrow">
            <Icon name="arrow-right" size={16} />
          </span>
        </Link>
        <Link className="quick-card is-green" href="/practice">
          <span className="quick-icon">
            <Icon name="book" size={22} />
          </span>
          <strong>题库练习</strong>
          <span>概念、步骤、解析三级提示，先自己想。</span>
          <span className="quick-arrow">
            <Icon name="arrow-right" size={16} />
          </span>
        </Link>
        <Link className="quick-card is-amber" href="/review">
          <span className="quick-icon">
            <Icon name="clock" size={22} />
          </span>
          <strong>复习中心</strong>
          <span>按遗忘曲线安排今天该复习的知识点。</span>
          <span className="quick-arrow">
            <Icon name="arrow-right" size={16} />
          </span>
        </Link>
      </div>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title has-icon">
              <span className="title-icon is-sm">
                <Icon name="clipboard" size={15} />
              </span>
              今日任务
            </h2>
            <Link className="section-link" href="/assignments">
              全部作业
            </Link>
          </div>
          {loading ? (
            <p className="hint">正在加载今天的安排…</p>
          ) : pendingAssignments.length === 0 ? (
            <div className="empty-state">
              <span className="empty-state-icon">
                <Icon name="check" size={24} />
              </span>
              <h2>今天的作业都完成了</h2>
              <p>可以花 10 分钟复习今天的内容，或者提前看看下一个单元。</p>
              <div className="empty-actions">
                <Link className="btn btn-sm" href="/review">
                  去复习中心
                </Link>
              </div>
            </div>
          ) : (
            <ul className="task-list">
              {pendingAssignments.slice(0, 4).map((item) => (
                <li key={item.id}>
                  <Link
                    className="task-item"
                    href={`/assignments/${item.id}`}
                    style={{ textDecoration: "none" }}
                  >
                    <span className="task-check">
                      <Icon name="clipboard" size={17} />
                    </span>
                    <div className="task-main">
                      <strong>{item.title}</strong>
                      <span>
                        {item.className ?? "班级作业"} · 截止 {formatDate(item.dueAt)}
                      </span>
                    </div>
                    <span className="task-side">待完成</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title has-icon">
              <span className="title-icon is-sm">
                <Icon name="chart" size={15} />
              </span>
              本周成长
            </h2>
            <Link className="section-link" href="/report">
              查看报告
            </Link>
          </div>
          <div className="stat-grid">
            <div className="stat-card">
              <div className="stat-value">{weekly?.attempts ?? 0}</div>
              <div className="stat-label">答题次数</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{percent(weekly?.correctRate ?? null)}</div>
              <div className="stat-label">正确率</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{stats.mastered}</div>
              <div className="stat-label">已掌握</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{stats.weak}</div>
              <div className="stat-label">待巩固</div>
            </div>
          </div>

          <p className="hint hint-spaced">
            本周学习 {activeDays} / 5 天，连续的学习节奏比一次刷很多题更重要。
          </p>
          <div className="progress-track" aria-hidden="true">
            <span className="progress-fill" style={{ width: `${goalProgress}%` }} />
          </div>
          <p className="hint">
            {weekly?.note ?? "完成一次诊断或练习后，这里会显示本周的学习证据。"}
          </p>
        </section>
      </div>

      <section className="tip-grid" aria-label="学习建议">
        <article className="tip-card">
          <span className="tip-icon">
            <Icon name="lightbulb" size={20} />
          </span>
          <strong>先想 30 秒，再看提示</strong>
          <p>
            提示不是答案。先说出自己卡在哪一步，再逐级打开概念提示、步骤提示和完整解析。
          </p>
        </article>
        <article className="tip-card is-amber">
          <span className="tip-icon">
            <Icon name="clock" size={20} />
          </span>
          <strong>每天 20 分钟，胜过周末补三小时</strong>
          <p>复习中心会按遗忘曲线安排内容，今天完成一次，明天再来一次就够。</p>
        </article>
        <article className="tip-card is-green">
          <span className="tip-icon">
            <Icon name="target" size={20} />
          </span>
          <strong>错题只补一个缺口</strong>
          <p>诊断会锁定 1-2 个目标知识点，先把这一步补稳，再回到整道题。</p>
        </article>
      </section>
    </div>
  );
}
