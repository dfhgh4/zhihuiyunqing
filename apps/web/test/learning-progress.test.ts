import { describe, expect, it } from "vitest";

import {
  buildLearningProgress,
  masteryBand,
  startOfWeekUtc,
} from "../lib/learning-progress";

const now = new Date("2026-11-26T12:00:00.000Z");

describe("startOfWeekUtc", () => {
  it("以周一为起点", () => {
    expect(startOfWeekUtc(now).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(
      startOfWeekUtc(new Date("2026-11-23T00:00:00.000Z")).toISOString(),
    ).toBe("2026-11-23T00:00:00.000Z");
    expect(
      startOfWeekUtc(new Date("2026-11-22T23:59:59.000Z")).toISOString(),
    ).toBe("2026-11-16T00:00:00.000Z");
  });
});

describe("masteryBand", () => {
  it("按 0.6 / 0.8 分档，未知证据单独标记", () => {
    expect(masteryBand(0.8, "ready")).toBe("mastered");
    expect(masteryBand(0.79, "ready")).toBe("practicing");
    expect(masteryBand(0.59, "ready")).toBe("weak");
    expect(masteryBand(null, "unknown")).toBe("unknown");
    expect(masteryBand(0.9, "unknown")).toBe("unknown");
  });
});

describe("buildLearningProgress", () => {
  const mastery = [
    {
      knowledgePointId: "kp-1",
      score: 0.9,
      evidenceState: "ready",
      attempts: 5,
      correct: 4,
      lastAttemptAt: "2026-11-25T09:00:00.000Z",
    },
    {
      knowledgePointId: "kp-2",
      score: 0.7,
      evidenceState: "ready",
      attempts: 3,
      correct: 2,
      lastAttemptAt: "2026-11-24T09:00:00.000Z",
    },
    {
      knowledgePointId: "kp-3",
      score: 0.4,
      evidenceState: "ready",
      attempts: 2,
      correct: 0,
      lastAttemptAt: "2026-11-20T09:00:00.000Z",
    },
    {
      knowledgePointId: "kp-4",
      score: null,
      evidenceState: "unknown",
      attempts: 0,
      correct: 0,
      lastAttemptAt: null,
    },
    {
      knowledgePointId: "kp-missing",
      score: 0.5,
      evidenceState: "ready",
      attempts: 1,
      correct: 0,
      lastAttemptAt: "2026-11-20T09:00:00.000Z",
    },
  ];
  const knowledgePoints = [
    {
      id: "kp-1",
      name: "一元一次方程",
      subjectId: "math",
      chapter: "第三章",
      grade: 7,
      semester: "上",
    },
    {
      id: "kp-2",
      name: "整式加减",
      subjectId: "math",
      chapter: "第三章",
      grade: 7,
      semester: "上",
    },
    {
      id: "kp-3",
      name: "光的反射",
      subjectId: "physics",
      chapter: "第四章",
      grade: 8,
      semester: "上",
    },
    {
      id: "kp-4",
      name: "几何图形",
      subjectId: "math",
      chapter: "第三章",
      grade: 7,
      semester: "上",
    },
  ];
  const attempts = [
    { isCorrect: true, createdAt: "2026-11-25T10:00:00.000Z" },
    { isCorrect: false, createdAt: "2026-11-24T10:00:00.000Z" },
    { isCorrect: true, createdAt: "2026-11-18T10:00:00.000Z" },
    { isCorrect: null, createdAt: "2026-11-10T10:00:00.000Z" },
    { isCorrect: true, createdAt: "2026-10-31T10:00:00.000Z" },
  ];
  const sessions = [
    { startedAt: "2026-11-25T10:00:00.000Z", activeSeconds: 1800 },
    { startedAt: "2026-11-18T10:00:00.000Z", activeSeconds: 600 },
    { startedAt: "2026-11-01T10:00:00.000Z", activeSeconds: 300 },
  ];

  it("按 4 个自然周分桶答题、正确率与学习时长", () => {
    const progress = buildLearningProgress({
      mastery,
      knowledgePoints,
      attempts,
      sessions,
      now,
    });

    expect(progress.weekly.map((week) => week.weekStart)).toEqual([
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
    ]);
    expect(progress.weekly[0]).toMatchObject({
      attempts: 0,
      correctRate: null,
      activeDays: 0,
      studyMinutes: 0,
    });
    expect(progress.weekly[1]).toMatchObject({
      attempts: 1,
      graded: 0,
      correctRate: null,
      activeDays: 1,
    });
    expect(progress.weekly[2]).toMatchObject({
      attempts: 1,
      correctRate: 1,
      studyMinutes: 10,
    });
    expect(progress.weekly[3]).toMatchObject({
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      attempts: 2,
      correct: 1,
      graded: 2,
      correctRate: 0.5,
      activeDays: 2,
      studyMinutes: 30,
    });
  });

  it("概览只统计近 4 周，并排除未知与缺失知识点", () => {
    const progress = buildLearningProgress({
      mastery,
      knowledgePoints,
      attempts,
      sessions,
      now,
    });
    expect(progress.overview).toEqual({
      tracked: 3,
      mastered: 1,
      weak: 1,
      averageScore: (0.9 + 0.7 + 0.4) / 3,
      attempts: 4,
      activeDays: 4,
      studyMinutes: 40,
    });
    expect(progress.chapters.flatMap((chapter) => chapter.knowledgePoints)).toHaveLength(
      4,
    );
    expect(
      progress.chapters
        .flatMap((chapter) => chapter.knowledgePoints)
        .some((point) => point.id === "kp-missing"),
    ).toBe(false);
  });

  it("按学科与章节聚合，未知知识点保留在热力图但不计入学科掌握", () => {
    const progress = buildLearningProgress({
      mastery,
      knowledgePoints,
      attempts,
      sessions,
      now,
    });
    expect(progress.subjects).toEqual([
      {
        subjectId: "math",
        tracked: 2,
        mastered: 1,
        weak: 0,
        averageScore: 0.8,
      },
      {
        subjectId: "physics",
        tracked: 1,
        mastered: 0,
        weak: 1,
        averageScore: 0.4,
      },
    ]);
    const mathChapter = progress.chapters.find(
      (chapter) => chapter.subjectId === "math" && chapter.chapter === "第三章",
    );
    expect(mathChapter?.knowledgePoints.map((point) => point.id)).toEqual([
      "kp-4",
      "kp-2",
      "kp-1",
    ]);
    expect(mathChapter?.knowledgePoints[0]?.band).toBe("unknown");
  });

  it("生成连续 28 天日历，区间外的数据不进入", () => {
    const progress = buildLearningProgress({
      mastery,
      knowledgePoints,
      attempts,
      sessions,
      now,
    });
    expect(progress.daily).toHaveLength(28);
    expect(progress.daily[0]?.date).toBe("2026-11-02");
    expect(progress.daily.at(-1)?.date).toBe("2026-11-29");
    expect(
      progress.daily.find((day) => day.date === "2026-11-25")?.attempts,
    ).toBe(1);
    expect(progress.daily.some((day) => day.date === "2026-10-31")).toBe(false);
  });

  it("没有任何证据时返回全零概览", () => {
    const progress = buildLearningProgress({
      mastery: [],
      knowledgePoints: [],
      attempts: [],
      sessions: [],
      now,
    });
    expect(progress.overview).toEqual({
      tracked: 0,
      mastered: 0,
      weak: 0,
      averageScore: null,
      attempts: 0,
      activeDays: 0,
      studyMinutes: 0,
    });
    expect(progress.subjects).toEqual([]);
    expect(progress.chapters).toEqual([]);
  });
});
