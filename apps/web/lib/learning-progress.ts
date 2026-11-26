/**
 * 学员学情聚合（DEVELOPMENT-PLAN §11.2 学情页）。
 *
 * 输入全部来自可重建证据：mastery（由 attempts 重算）、attempts 与
 * learning_sessions.active_seconds。纯函数便于固定时间做回归测试。
 */

export type ProgressMasteryInput = {
  knowledgePointId: string;
  score: number | null;
  evidenceState: string;
  attempts: number;
  correct: number;
  lastAttemptAt: string | null;
};

export type ProgressKnowledgePointMeta = {
  id: string;
  name: string;
  subjectId: string;
  chapter: string | null;
  grade: number | null;
  semester: string | null;
};

export type ProgressAttemptInput = {
  isCorrect: boolean | null;
  createdAt: string;
};

export type ProgressSessionInput = {
  startedAt: string;
  activeSeconds: number;
};

export type MasteryBand = "mastered" | "practicing" | "weak" | "unknown";

export type ProgressKnowledgePoint = {
  id: string;
  name: string;
  score: number | null;
  band: MasteryBand;
  evidenceState: string;
  attempts: number;
  correct: number;
  lastAttemptAt: string | null;
};

export type ProgressChapter = {
  subjectId: string;
  chapter: string;
  knowledgePoints: ProgressKnowledgePoint[];
};

export type ProgressSubject = {
  subjectId: string;
  tracked: number;
  mastered: number;
  weak: number;
  averageScore: number | null;
};

export type ProgressWeek = {
  weekStart: string;
  weekEnd: string;
  attempts: number;
  correct: number;
  graded: number;
  correctRate: number | null;
  activeDays: number;
  studyMinutes: number;
};

export type ProgressDay = {
  date: string;
  attempts: number;
};

export type LearningProgress = {
  overview: {
    tracked: number;
    mastered: number;
    weak: number;
    averageScore: number | null;
    attempts: number;
    activeDays: number;
    studyMinutes: number;
  };
  subjects: ProgressSubject[];
  chapters: ProgressChapter[];
  weekly: ProgressWeek[];
  daily: ProgressDay[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** 周一为一周起点（UTC），与周报保持一致。 */
export function startOfWeekUtc(date: Date): Date {
  const value = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() - (day - 1));
  return value;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function masteryBand(score: number | null, evidenceState: string): MasteryBand {
  if (score === null || evidenceState === "unknown") return "unknown";
  if (score >= 0.8) return "mastered";
  if (score < 0.6) return "weak";
  return "practicing";
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function buildLearningProgress(input: {
  mastery: ProgressMasteryInput[];
  knowledgePoints: ProgressKnowledgePointMeta[];
  attempts: ProgressAttemptInput[];
  sessions: ProgressSessionInput[];
  now?: Date;
  weeks?: number;
}): LearningProgress {
  const now = input.now ?? new Date();
  const weeks = Math.max(1, Math.min(12, input.weeks ?? 4));
  const currentWeekStart = startOfWeekUtc(now);
  const firstWeekStart = addDays(currentWeekStart, -7 * (weeks - 1));
  const rangeEnd = addDays(currentWeekStart, 7);

  const attemptTimes = input.attempts
    .map((row) => ({ ...row, at: new Date(row.createdAt) }))
    .filter((row) => Number.isFinite(row.at.getTime()));
  const sessionTimes = input.sessions
    .map((row) => ({ ...row, at: new Date(row.startedAt) }))
    .filter((row) => Number.isFinite(row.at.getTime()));

  const weekly: ProgressWeek[] = [];
  for (let index = 0; index < weeks; index += 1) {
    const start = addDays(firstWeekStart, index * 7);
    const end = addDays(start, 7);
    const rows = attemptTimes.filter((row) => row.at >= start && row.at < end);
    const graded = rows.filter((row) => row.isCorrect !== null);
    const correct = graded.filter((row) => row.isCorrect === true).length;
    const studySeconds = sessionTimes
      .filter((row) => row.at >= start && row.at < end)
      .reduce((sum, row) => sum + row.activeSeconds, 0);
    weekly.push({
      weekStart: dateKey(start),
      weekEnd: dateKey(addDays(end, -1)),
      attempts: rows.length,
      correct,
      graded: graded.length,
      correctRate: graded.length === 0 ? null : correct / graded.length,
      activeDays: new Set(rows.map((row) => dateKey(row.at))).size,
      studyMinutes: Math.round(studySeconds / 60),
    });
  }

  const daily: ProgressDay[] = [];
  for (let index = 0; index < weeks * 7; index += 1) {
    const day = addDays(firstWeekStart, index);
    const next = addDays(day, 1);
    daily.push({
      date: dateKey(day),
      attempts: attemptTimes.filter((row) => row.at >= day && row.at < next).length,
    });
  }

  const inRangeAttempts = attemptTimes.filter(
    (row) => row.at >= firstWeekStart && row.at < rangeEnd,
  );
  const overview = {
    tracked: 0,
    mastered: 0,
    weak: 0,
    averageScore: null as number | null,
    attempts: inRangeAttempts.length,
    activeDays: new Set(inRangeAttempts.map((row) => dateKey(row.at))).size,
    studyMinutes: Math.round(
      sessionTimes
        .filter((row) => row.at >= firstWeekStart && row.at < rangeEnd)
        .reduce((sum, row) => sum + row.activeSeconds, 0) / 60,
    ),
  };

  const metaById = new Map(input.knowledgePoints.map((meta) => [meta.id, meta]));
  const chapterMap = new Map<string, ProgressChapter>();
  const subjectScores = new Map<string, number[]>();
  const subjectCounts = new Map<
    string,
    { tracked: number; mastered: number; weak: number }
  >();

  for (const row of input.mastery) {
    const meta = metaById.get(row.knowledgePointId);
    if (!meta) continue;
    const band = masteryBand(row.score, row.evidenceState);
    if (band !== "unknown") {
      overview.tracked += 1;
      if (band === "mastered") overview.mastered += 1;
      if (band === "weak") overview.weak += 1;
      const scores = subjectScores.get(meta.subjectId) ?? [];
      if (row.score !== null) scores.push(row.score);
      subjectScores.set(meta.subjectId, scores);
      const counts = subjectCounts.get(meta.subjectId) ?? {
        tracked: 0,
        mastered: 0,
        weak: 0,
      };
      counts.tracked += 1;
      if (band === "mastered") counts.mastered += 1;
      if (band === "weak") counts.weak += 1;
      subjectCounts.set(meta.subjectId, counts);
    }

    const chapter = meta.chapter ?? "未分章";
    const key = `${meta.subjectId}:${chapter}`;
    const group = chapterMap.get(key) ?? {
      subjectId: meta.subjectId,
      chapter,
      knowledgePoints: [],
    };
    group.knowledgePoints.push({
      id: meta.id,
      name: meta.name,
      score: row.score,
      band,
      evidenceState: row.evidenceState,
      attempts: row.attempts,
      correct: row.correct,
      lastAttemptAt: row.lastAttemptAt,
    });
    chapterMap.set(key, group);
  }

  overview.averageScore = average(
    input.mastery
      .filter(
        (row) =>
          row.score !== null &&
          row.evidenceState !== "unknown" &&
          metaById.has(row.knowledgePointId),
      )
      .map((row) => row.score as number),
  );

  const subjects: ProgressSubject[] = [...subjectCounts.entries()]
    .map(([subjectId, counts]) => ({
      subjectId,
      ...counts,
      averageScore: average(subjectScores.get(subjectId) ?? []),
    }))
    .sort((a, b) => b.tracked - a.tracked || a.subjectId.localeCompare(b.subjectId));

  const chapters = [...chapterMap.values()].sort(
    (a, b) =>
      a.subjectId.localeCompare(b.subjectId) ||
      a.chapter.localeCompare(b.chapter, "zh-CN"),
  );
  for (const chapter of chapters) {
    chapter.knowledgePoints.sort(
      (a, b) =>
        (a.score ?? -1) - (b.score ?? -1) ||
        a.name.localeCompare(b.name, "zh-CN"),
    );
  }

  return { overview, subjects, chapters, weekly, daily };
}
