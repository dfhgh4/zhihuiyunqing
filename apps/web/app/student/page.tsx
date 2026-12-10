"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { gradeLabel } from "@/lib/grades";

type Me = {
  user: { name: string | null; gradeLevel: number | null };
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

type ReviewQueue = {
  counts: {
    due: number;
    upcoming: number;
    needsHelp: number;
    totalPending: number;
  };
};

type MistakeQuestion = {
  questionId: string;
  stem: string;
  status: string;
  knowledgePointName: string | null;
  lastWrongAt: string | null;
  redoHref: string | null;
};

type MistakeGroup = {
  knowledgePointId: string;
  knowledgePointName: string;
  chapter: string | null;
  mastery: { score: number | null; state: string };
  open: number;
  questions: MistakeQuestion[];
};

type MistakeBook = {
  overview: { total: number; open: number; corrected: number; knowledgePoints: number };
  groups: MistakeGroup[];
};

type PlanStep = {
  no: string;
  title: string;
  subtitle: string;
  status: string;
  tone: string;
  href: string;
};

function greetingFor(hour: number): string {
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

function formatShortDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
}

function percent(value: number | null): string {
  if (value === null) return "—";
  return `${Math.round(value * 100)}%`;
}

export default function StudentHomePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [weekly, setWeekly] = useState<WeeklyPayload | null>(null);
  const [mastery, setMastery] = useState<MasteryRow[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [review, setReview] = useState<ReviewQueue | null>(null);
  const [mistakes, setMistakes] = useState<MistakeBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [greeting, setGreeting] = useState("你好");
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);

    const results = await Promise.allSettled([
      api<Me>("/api/me"),
      api<{ payload: WeeklyPayload }>("/api/reports/weekly"),
      api<{ mastery: MasteryRow[] }>("/api/mastery"),
      api<{ assignments: Assignment[] }>("/api/student/assignments"),
      api<ReviewQueue>("/api/review/queue"),
      api<MistakeBook>("/api/student/mistakes?status=open"),
    ]);

    if (requestId !== requestRef.current) return;

    const [meResult, weeklyResult, masteryResult, assignmentResult, reviewResult, mistakeResult] =
      results;

    if (meResult.status === "fulfilled" && meResult.value?.user) setMe(meResult.value);
    if (weeklyResult.status === "fulfilled") setWeekly(weeklyResult.value?.payload ?? null);
    if (masteryResult.status === "fulfilled") setMastery(masteryResult.value?.mastery ?? []);
    if (assignmentResult.status === "fulfilled") {
      setAssignments(assignmentResult.value?.assignments ?? []);
    }
    if (reviewResult.status === "fulfilled") setReview(reviewResult.value ?? null);
    if (mistakeResult.status === "fulfilled") setMistakes(mistakeResult.value ?? null);

    if (results.every((result) => result.status === "rejected")) {
      setError("今天的安排加载失败，请重试。");
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    setGreeting(greetingFor(new Date().getHours()));
    void load();
  }, [load]);

  const scoredMastery = useMemo(
    () => mastery.filter((row) => row.score !== null),
    [mastery],
  );

  const stats = useMemo(() => {
    const mastered = scoredMastery.filter((row) => (row.score ?? 0) >= 0.8).length;
    const weak = scoredMastery.filter((row) => (row.score ?? 0) < 0.6).length;
    return { mastered, weak, tracked: scoredMastery.length };
  }, [scoredMastery]);

  const pendingAssignments = useMemo(
    () => assignments.filter((item) => item.status === "published" && !item.submissionId),
    [assignments],
  );

  const weakGroup = useMemo(() => {
    const groups = (mistakes?.groups ?? []).filter((group) => group.open > 0);
    groups.sort(
      (left, right) =>
        (left.mastery.score ?? 1) - (right.mastery.score ?? 1),
    );
    return groups[0] ?? null;
  }, [mistakes]);

  const openMistakes = useMemo(() => {
    return (mistakes?.groups ?? [])
      .flatMap((group) =>
        group.questions
          .filter((question) => question.status === "open")
          .map((question) => ({
            ...question,
            knowledgePointName:
              question.knowledgePointName ?? group.knowledgePointName,
          })),
      )
      .sort((left, right) =>
        (right.lastWrongAt ?? "").localeCompare(left.lastWrongAt ?? ""),
      )
      .slice(0, 2);
  }, [mistakes]);

  const dueCount = review?.counts?.due ?? 0;
  const activeDays = Math.min(weekly?.activeDays ?? 0, 5);
  const name = me?.user?.name?.trim() || "同学";

  const plan = useMemo<{ steps: PlanStep[]; cta: { label: string; href: string } }>(() => {
    const firstAssignment = pendingAssignments[0];
    const hasEvidence = scoredMastery.length > 0;

    const step1: PlanStep = firstAssignment
      ? {
          no: "1",
          title: `完成 ${firstAssignment.title}`,
          subtitle: `${firstAssignment.className ?? "班级作业"} · 截止 ${formatDate(firstAssignment.dueAt)}`,
          status: "待完成",
          tone: "",
          href: `/assignments/${firstAssignment.id}`,
        }
      : !hasEvidence
        ? {
            no: "1",
            title: "做 5 道校准题",
            subtitle: "先建立第一份掌握度证据",
            status: "开始",
            tone: "",
            href: "/onboarding",
          }
        : {
            no: "1",
            title: "诊断 6–12 题",
            subtitle: "锁定今天最可能卡住的一步",
            status: "建议",
            tone: "",
            href: "/diagnosis",
          };

    const step2: PlanStep = weakGroup
      ? {
          no: "2",
          title: `补 1 步 · ${weakGroup.knowledgePointName}`,
          subtitle:
            weakGroup.mastery.score !== null
              ? `掌握度 ${Math.round(weakGroup.mastery.score * 100)}% · ${weakGroup.open} 道错题待补`
              : `${weakGroup.open} 道错题待补`,
          status: "待开始",
          tone: "gray",
          href: `/practice/${weakGroup.knowledgePointId}`,
        }
      : {
          no: "2",
          title: "补一个缺口",
          subtitle: "完成诊断后，这里会给出下一步",
          status: "待诊断",
          tone: "gray",
          href: "/diagnosis",
        };

    const step3: PlanStep =
      dueCount > 0
        ? {
            no: "3",
            title: `复习 ${dueCount} 个知识点`,
            subtitle: "按遗忘曲线安排，约 8 分钟",
            status: "待开始",
            tone: "gray",
            href: "/review",
          }
        : {
            no: "3",
            title: "复习错题",
            subtitle: "今天没有到期任务，可回看错题本",
            status: "可选",
            tone: "gray",
            href: "/mistakes",
          };

    const cta = firstAssignment
      ? { label: "继续作业", href: `/assignments/${firstAssignment.id}` }
      : !hasEvidence
        ? { label: "做 5 道校准题", href: "/onboarding" }
        : weakGroup
          ? { label: "去补这一步", href: `/practice/${weakGroup.knowledgePointId}` }
          : { label: "开始诊断", href: "/diagnosis" };

    return { steps: [step1, step2, step3], cta };
  }, [pendingAssignments, scoredMastery.length, weakGroup, dueCount]);

  const title = weakGroup
    ? "今天 15 分钟，只补一个缺口。"
    : scoredMastery.length === 0
      ? "先花 5 分钟，找到今天的起点。"
      : pendingAssignments.length > 0
        ? "先完成作业，再补一个缺口。"
        : "今天把这几件事走完。";

  const lede = weakGroup
    ? `先补「${weakGroup.knowledgePointName}」，再回到今天的计划；证据不足时先补测。`
    : scoredMastery.length === 0
      ? "5 道校准题会建立第一份掌握度证据；不排名，只看下一步。"
      : "先判分，再沿先修链找到真正卡住的那一步。";

  return (
    <div>
      <div className="today-head">
        <p className="today-greeting">
          <Icon name="spark" size={14} />
          {greeting}，{name}
          {me?.user.gradeLevel ? (
            <Link className="tag" href="/settings">
              {gradeLabel(me.user.gradeLevel)}
            </Link>
          ) : null}
        </p>
        <h1 className="today-title">
          {loading ? "正在准备今天的安排…" : title}
        </h1>
        <p className="today-lede">
          {loading ? "正在读取本周的学习证据与错题。" : lede}
        </p>
      </div>

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div className="today-grid">
        <div className="today-main">
          <section className="panel today-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="target" size={15} />
                </span>
                今日计划
              </h2>
              <span className="tag">约 15 分钟</span>
            </div>

            {loading ? (
              <LoadingState label="正在加载今日计划…" lines={3} />
            ) : (
              <>
                <div className="today-plan">
                  {plan.steps.map((step) => (
                    <Link className="today-step" href={step.href} key={step.no}>
                      <span className="today-step-no">{step.no}</span>
                      <span className="today-step-main">
                        <strong>{step.title}</strong>
                        <span>{step.subtitle}</span>
                      </span>
                      <span className={`tag ${step.tone}`}>{step.status}</span>
                    </Link>
                  ))}
                </div>
                <div className="today-cta">
                  <Link className="btn" href={plan.cta.href}>
                    {plan.cta.label}
                    <Icon name="arrow-right" size={16} />
                  </Link>
                </div>
              </>
            )}
          </section>

          <section className="panel today-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="layers" size={15} />
                </span>
                最近错题
              </h2>
              <Link className="section-link" href="/mistakes">
                全部错题
              </Link>
            </div>

            {loading ? (
              <LoadingState label="正在读取错题…" lines={2} />
            ) : openMistakes.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon">
                  <Icon name="check" size={24} />
                </span>
                <h2>暂时没有待补错题</h2>
                <p>完成一次诊断或练习后，错题会按知识点归档到这里。</p>
                <div className="empty-actions">
                  <Link className="btn btn-sm" href="/practice">
                    去练习
                  </Link>
                </div>
              </div>
            ) : (
              <div className="today-mistakes">
                {openMistakes.map((item) => (
                  <Link
                    className="today-mistake"
                    href={item.redoHref ?? "/mistakes"}
                    key={item.questionId}
                  >
                    <span className="today-mistake-mark">
                      <Icon name="x" size={15} />
                    </span>
                    <span className="today-mistake-main">
                      <strong>{item.stem}</strong>
                      <span>
                        {item.knowledgePointName ?? "待归类"} ·{" "}
                        {formatShortDate(item.lastWrongAt)}
                      </span>
                    </span>
                    <Icon name="arrow-right" size={15} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="today-side">
          <section className="panel today-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="clock" size={15} />
                </span>
                本周节奏
              </h2>
              <span className="tag">{activeDays} / 5 天</span>
            </div>

            <div className="today-rhythm" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, index) => (
                <span className={activeDays > index ? "is-on" : ""} key={index} />
              ))}
            </div>
            <p className="today-note">
              {weekly?.note ?? "完成一次诊断或练习后，这里会显示本周的学习证据。"}
            </p>

            <div className="stat-grid" style={{ marginTop: 14 }}>
              <div className="stat-card">
                <div className="stat-value">{loading ? "—" : weekly?.attempts ?? 0}</div>
                <div className="stat-label">本周答题</div>
              </div>
              <div className="stat-card">
                <div className="stat-value">
                  {loading ? "—" : percent(weekly?.correctRate ?? null)}
                </div>
                <div className="stat-label">本周正确率</div>
              </div>
              <div className="stat-card">
                <div className="stat-value">{loading ? "—" : weekly?.activeDays ?? 0}</div>
                <div className="stat-label">学习天数</div>
              </div>
              <div className="stat-card">
                <div className="stat-value">{loading ? "—" : stats.mastered}</div>
                <div className="stat-label">暂定掌握</div>
              </div>
            </div>
          </section>

          <section className="panel today-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="book" size={15} />
                </span>
                需要时再打开
              </h2>
            </div>
            <div className="today-resources">
              <Link className="today-resource" href="/textbook">
                <Icon name="book" size={15} />
                教材库
              </Link>
              <Link className="today-resource" href="/mistakes">
                <Icon name="layers" size={15} />
                错题本
              </Link>
              <Link className="today-resource" href="/assignments">
                <Icon name="clipboard" size={15} />
                我的作业
              </Link>
              <Link className="today-resource" href="/ai">
                <Icon name="spark" size={15} />
                AI 学习空间
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
