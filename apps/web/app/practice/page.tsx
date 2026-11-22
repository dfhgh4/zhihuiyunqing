import Link from "next/link";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  questionKnowledgePoints,
  questions,
  subjects,
} from "@k12/db";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { AUTO_GRADABLE_TYPES } from "@/lib/practice";
import { studentVisibleQuestionCondition } from "@/lib/question-visibility";

// 题库按数据库实时读取，避免构建期静态化。
export const dynamic = "force-dynamic";

const SUBJECT_ORDER = [
  "chinese",
  "math",
  "english",
  "physics",
  "chemistry",
  "biology",
  "history",
  "geography",
  "morals",
  "science",
];

const GRADE_CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const HIGH_CN = ["一", "二", "三"];

function gradeLabel(grade: number, semester: string | null): string {
  const suffix = semester ?? "";
  if (grade <= 9) return `${GRADE_CN[grade] ?? grade}年级${suffix}`;
  return `高${HIGH_CN[grade - 10] ?? grade}${suffix}`;
}

function subjectRank(subjectId: string): number {
  const index = SUBJECT_ORDER.indexOf(subjectId);
  return index >= 0 ? index : SUBJECT_ORDER.length;
}

type KpRow = {
  id: string;
  name: string;
  grade: number;
  semester: string | null;
  chapter: string | null;
  subjectId: string;
  subjectName: string;
};

export default async function PracticeCatalogPage() {
  const kpRows = await contentDb
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
      chapter: knowledgePoints.chapter,
      subjectId: knowledgePoints.subjectId,
      subjectName: subjects.name,
    })
    .from(knowledgePoints)
    .innerJoin(subjects, eq(subjects.id, knowledgePoints.subjectId))
    .where(eq(knowledgePoints.source, "imported"))
    .orderBy(
      asc(knowledgePoints.grade),
      asc(knowledgePoints.semester),
      asc(knowledgePoints.chapter),
      asc(knowledgePoints.name),
    );

  const countRows = await contentDb
    .select({
      kpId: questionKnowledgePoints.knowledgePointId,
      count: sql<number>`count(*)::int`,
    })
    .from(questionKnowledgePoints)
    .innerJoin(questions, eq(questions.id, questionKnowledgePoints.questionId))
    .where(
      and(
        eq(questions.source, "imported"),
        inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
        studentVisibleQuestionCondition(),
      ),
    )
    .groupBy(questionKnowledgePoints.knowledgePointId);

  const countByKp = new Map(countRows.map((row) => [row.kpId, Number(row.count)]));

  const subjectGroups = new Map<
    string,
    {
      subjectId: string;
      subjectName: string;
      total: number;
      kpCount: number;
      grades: Map<string, KpRow[]>;
    }
  >();
  for (const kp of kpRows) {
    let group = subjectGroups.get(kp.subjectId);
    if (!group) {
      group = {
        subjectId: kp.subjectId,
        subjectName: kp.subjectName,
        total: 0,
        kpCount: 0,
        grades: new Map(),
      };
      subjectGroups.set(kp.subjectId, group);
    }
    const label = gradeLabel(kp.grade, kp.semester);
    const bucket = group.grades.get(label) ?? [];
    bucket.push(kp);
    group.grades.set(label, bucket);
    group.total += countByKp.get(kp.id) ?? 0;
    group.kpCount += 1;
  }

  const groups = [...subjectGroups.values()].sort(
    (a, b) => subjectRank(a.subjectId) - subjectRank(b.subjectId),
  );
  const totalQuestions = groups.reduce((sum, group) => sum + group.total, 0);

  return (
    <div>
      <PageHeader
        title="题库练习"
        lede="原创·可商用 v1.0，按学科、年级和知识点直接练习。判断题以「正确 / 错误」单选呈现；多选题需选全正确项；主观题暂不进入当前练习。"
        actions={
          <span className="tag">
            {totalQuestions} 题 · {kpRows.length} 个知识点
          </span>
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/path">
          返回学习路径
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/onboarding">
          数学校准题
        </Link>
      </PageActions>

      {groups.length === 0 ? (
        <EmptyState
          title="题库还没有可练习的知识点"
          description="请先执行 pnpm db:etl:question-bank 导入题库。"
          action={
            <Link className="btn btn-ghost" href="/path">
              返回学习路径
            </Link>
          }
        />
      ) : (
        groups.map((group, groupIndex) => (
          <details
            className="bank-group"
            key={group.subjectId}
            open={groupIndex === 0}
          >
            <summary>
              <span>{group.subjectName}</span>
              <span className="tag">
                {group.total} 题 · {group.kpCount} 个知识点
              </span>
            </summary>

            {[...group.grades.entries()].map(([label, items]) => (
              <section
                className="bank-grade"
                key={label}
                aria-label={`${group.subjectName} ${label}`}
              >
                <h3>{label}</h3>
                <div className="path-thread">
                  {items.map((kp, index) => {
                    const count = countByKp.get(kp.id) ?? 0;
                    return (
                      <article className="thread-item" key={kp.id}>
                        <span className="thread-marker">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <div className="thread-body">
                          <h3 className="thread-title">{kp.name}</h3>
                          <p className="thread-reason">
                            {kp.chapter ?? "未分章"} · 可自动判分 {count} 题
                          </p>
                          <div className="thread-actions">
                            {count > 0 ? (
                              <Link
                                className="btn btn-ghost btn-sm"
                                href={`/practice/${kp.id}`}
                              >
                                去练习
                              </Link>
                            ) : (
                              <span className="tag">暂无客观题</span>
                            )}
                            {kp.subjectId !== "math" && count > 0 && (
                              <Link
                                className="btn btn-ghost btn-sm"
                                href={`/path?subject=${encodeURIComponent(kp.subjectId)}&target=${encodeURIComponent(kp.id)}`}
                              >
                                生成路径
                              </Link>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </details>
        ))
      )}
    </div>
  );
}
