"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import type { QuestionMistakeDetail } from "@/lib/teacher-mistake-types";

const TYPE_LABEL: Record<string, string> = {
  single_choice: "单选题",
  multi_choice: "多选题",
  true_false: "判断题",
  fill_blank: "填空题",
  calculation: "计算题",
  short_answer: "简答题",
  proof: "证明题",
};

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function formatTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MistakeDetailPage({
  params,
}: {
  params: Promise<{ id: string; questionId: string }>;
}) {
  const [ids, setIds] = useState<{ classId: string; questionId: string } | null>(
    null,
  );
  const [detail, setDetail] = useState<QuestionMistakeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void params.then((value) =>
      setIds({ classId: value.id, questionId: value.questionId }),
    );
  }, [params]);

  const load = useCallback(async (classId: string, questionId: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ detail: QuestionMistakeDetail }>(
        `/api/teacher/classes/${classId}/mistakes/${questionId}`,
      );
      setDetail(data.detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载错题详情失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (ids) void load(ids.classId, ids.questionId);
  }, [ids, load]);

  if (loading) return <LoadingState label="正在汇总错题证据…" lines={5} />;

  if (error || !detail || !ids) {
    return (
      <div>
        <PageHeader eyebrow="教师端 · 共性错题" title="错题详情" />
        <PageActions className="page-actions-before">
          <Link
            className="btn btn-ghost btn-sm"
            href={ids ? `/teacher/classes/${ids.classId}` : "/teacher"}
          >
            返回班级学情
          </Link>
        </PageActions>
        <ErrorState
          message={error ?? "错题详情不可用"}
          onRetry={ids ? () => load(ids.classId, ids.questionId) : undefined}
        />
      </div>
    );
  }

  const { question, overview } = detail;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 共性错题"
        title="错题详情"
        lede={`${detail.class.name} · ${detail.class.grade} 年级 · 只看本班作业作答，不包含练习记录。`}
        actions={<span className="tag">{TYPE_LABEL[question.type] ?? question.type}</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href={`/teacher/classes/${detail.class.id}`}>
          返回班级学情
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          教师工作台
        </Link>
      </PageActions>

      <section className="metric-strip" aria-label="错题统计">
        <div className="metric">
          <div className="metric-value">{overview.attempts}</div>
          <div className="metric-label">作答次数</div>
        </div>
        <div className="metric">
          <div className="metric-value">{overview.wrongAttempts}</div>
          <div className="metric-label">错误次数</div>
        </div>
        <div className="metric">
          <div className="metric-value">{overview.wrongStudents}</div>
          <div className="metric-label">涉及学生</div>
        </div>
        <div className="metric">
          <div className="metric-value">{percent(overview.correctRate)}</div>
          <div className="metric-label">本班正确率</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="book" size={15} />
            </span>
            题目
          </h2>
          <span className="sheet-note">
            {formatTime(overview.firstWrongAt)} – {formatTime(overview.lastWrongAt)}
          </span>
        </div>
        <p className="version-text" style={{ whiteSpace: "pre-wrap" }}>
          {question.stem}
        </p>
        {question.figureSvg && (
          // data URI SVG 无法交给 next/image 优化，这里用原生 img 并提供 alt。
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="q-figure"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(question.figureSvg)}`}
            alt="题目配图"
          />
        )}
        <p className="candidate-meta">
          知识点：
          {question.knowledgePoints.length > 0
            ? question.knowledgePoints.map((kp) => kp.name).join(" / ")
            : "未映射"}
        </p>
        {question.correctAnswer && (
          <p className="candidate-meta">正确答案：{question.correctAnswer}</p>
        )}
        {question.solution && (
          <p className="version-text" style={{ whiteSpace: "pre-wrap" }}>
            解析：{question.solution}
          </p>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="chart" size={15} />
            </span>
            选项分布
          </h2>
          <span className="sheet-note">占本班全部作答</span>
        </div>
        {question.options ? (
          <ul className="version-list">
            {question.options.map((option) => (
              <li className="version-item" key={option.key}>
                <div className="version-head">
                  <strong>
                    {option.key}. {option.text}
                  </strong>
                  <span className="candidate-meta">
                    {option.count} 次 · {percent(option.share)}
                    {option.isCorrect ? " · 正确答案" : ""}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  style={{
                    height: 8,
                    borderRadius: 999,
                    background: "var(--line)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.round(option.share * 100)}%`,
                      height: "100%",
                      background: option.isCorrect
                        ? "var(--green)"
                        : "var(--accent)",
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">该题型没有选项，以下展示典型错误答案。</p>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="alert" size={15} />
            </span>
            典型错误答案
          </h2>
          <span className="sheet-note">占错误作答</span>
        </div>
        {detail.answers.length === 0 ? (
          <EmptyState
            as="h3"
            title="暂时没有错误答案"
            description="本班该题作答全部正确，或作答尚未完成判分。"
          />
        ) : (
          <ul className="version-list">
            {detail.answers.map((item) => (
              <li className="version-item" key={item.answer}>
                <div className="version-head">
                  <strong>{item.answer}</strong>
                  <span className="candidate-meta">
                    {item.count} 次 · {percent(item.share)} · {item.students} 人
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="detail-grid">
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">涉及学生</h2>
            <span className="sheet-note">{detail.students.length} 人</span>
          </div>
          {detail.students.length === 0 ? (
            <p className="hint">暂无学生答错。</p>
          ) : (
            <div className="thread">
              {detail.students.map((student) => (
                <article className="data-row" key={student.userId}>
                  <span>
                    <strong>{student.name}</strong>
                    <span className="candidate-meta">
                      最近答错 {formatTime(student.lastWrongAt)}
                    </span>
                  </span>
                  <span className="tag tag-red">{student.wrongAttempts} 次</span>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">知识点掌握度</h2>
            <span className="sheet-note">班级平均</span>
          </div>
          {detail.mastery.length === 0 ? (
            <p className="hint">该题暂未映射知识点。</p>
          ) : (
            <div className="thread">
              {detail.mastery.map((row) => (
                <article className="data-row" key={row.kpId}>
                  <span>
                    <strong>{row.name}</strong>
                    <span className="candidate-meta">
                      {row.evidenceCount === 0
                        ? "暂无掌握度证据"
                        : `基于 ${row.evidenceCount} 条掌握度记录`}
                    </span>
                  </span>
                  <span className="tag">{percent(row.average)}</span>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
