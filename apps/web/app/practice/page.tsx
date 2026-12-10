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
import { getSession } from "@/lib/auth";
import { isSubjectEnabled } from "@/lib/features";
import {
  GRADE_OPTIONS,
  gradeLabel,
  matchesGradeScope,
  parseGradeLevel,
} from "@/lib/grades";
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

function gradeHeading(grade: number, semester: string | null): string {
  const label = gradeLabel(grade) ?? `${grade}年级`;
  return `${label}${semester ?? ""}`;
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

export default async function PracticeCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ grade?: string }>;
}) {
  const query = await searchParams;
  const session = await getSession();
  const userGrade = session?.user.gradeLevel ?? null;
  const selectedGrade =
    query.grade === "all"
      ? null
      : query.grade
        ? (parseGradeLevel(query.grade) ?? userGrade)
        : userGrade;

  const countRows = await contentDb
    .select({
      kpId: questionKnowledgePoints.knowledgePointId,
      count: sql<number>`count(distinct ${questions.id})::int`,
    })
    .from(questionKnowledgePoints)
    .innerJoin(questions, eq(questions.id, questionKnowledgePoints.questionId))
    .where(
      and(
        eq(questionKnowledgePoints.isPrimary, true),
        inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
        studentVisibleQuestionCondition(),
      ),
    )
    .groupBy(questionKnowledgePoints.knowledgePointId);

  const countByKp = new Map(countRows.map((row) => [row.kpId, Number(row.count)]));
  const kpIds = [...countByKp.keys()];

  const kpRows =
    kpIds.length === 0
      ? []
      : await contentDb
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
          .where(inArray(knowledgePoints.id, kpIds))
          .orderBy(
            asc(knowledgePoints.grade),
            asc(knowledgePoints.semester),
            asc(knowledgePoints.chapter),
            asc(knowledgePoints.name),
          );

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
    if (!isSubjectEnabled(kp.subjectId)) continue;
    if (!matchesGradeScope(kp.grade, selectedGrade)) continue;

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
    const label = gradeHeading(kp.grade, kp.semester);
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

      <form className="toolbar" method="get">
        <label className="field">
          <span className="label">年级</span>
          <select
            className="input"
            name="grade"
            defaultValue={selectedGrade === null ? "all" : String(selectedGrade)}
          >
            <option value="all">全部年级</option>
            {GRADE_OPTIONS.map((option) => (
              <option value={option.level} key={option.level}>
                {option.stage} · {option.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-sm" type="submit">
          筛选
        </button>
      </form>

      {selectedGrade !== null && (
        <p className="hint hint-before">
          已按 {gradeLabel(selectedGrade)} 匹配题库；需要调整可在
          <Link href="/settings">账号与设置</Link>修改。
        </p>
      )}

      {groups.length === 0 ? (
        <EmptyState
          title={
            selectedGrade === null
              ? "题库还没有可练习的知识点"
              : `暂时没有 ${gradeLabel(selectedGrade)} 的练习题`
          }
          description={
            selectedGrade === null
              ? "请先执行 pnpm db:etl:question-bank 导入题库。"
              : "可以切换到全部年级，或先到教材库查看对应年级的教材。"
          }
          action={
            <Link
              className="btn btn-ghost"
              href={selectedGrade === null ? "/path" : "/practice?grade=all"}
            >
              {selectedGrade === null ? "返回学习路径" : "查看全部年级"}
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
