"use client";

import type { ReactNode } from "react";

import { RichQuestionText } from "./rich-question-text";

export type QuestionOption = { key: string; text: string };

export type QuestionAsset = {
  id: string;
  role: string;
  url: string | null;
};

export type QuestionData = {
  id: string;
  stem: string;
  type: string;
  options?: QuestionOption[] | null;
  difficulty?: number;
  figureSvg?: string | null;
  assets?: QuestionAsset[] | null;
};

export function QuestionBlock({
  index,
  question,
  answer = "",
  onAnswerChange,
  meta,
  actions,
  result,
  disabled = false,
  placeholder = "输入答案",
  headingLevel = 2,
}: {
  index: number;
  question: QuestionData;
  answer?: string;
  onAnswerChange: (value: string) => void;
  meta?: string;
  actions?: ReactNode;
  result?: ReactNode;
  disabled?: boolean;
  placeholder?: string;
  headingLevel?: 2 | 3;
}) {
  const hasOptions = Array.isArray(question.options) && question.options.length > 0;
  const isMultiChoice = question.type === "multi_choice";
  const selectedKeys = new Set(
    answer
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .split("")
      .filter(Boolean),
  );
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div className="q-block">
      <div className="q-head">
        <span className="q-index">{String(index + 1).padStart(2, "0")}</span>
        <span className="q-meta">
          {meta ?? (question.difficulty ? `难度 ${question.difficulty}` : "")}
        </span>
      </div>

      <Heading className="q-stem">
        <RichQuestionText text={question.stem} />
      </Heading>

      {question.assets
        ?.filter((asset) => asset.url && asset.role !== "answer_figure")
        .map((asset) => (
          // 题目配图来自 S3 签名 URL，尺寸未知，用原生 img 保持原始比例。
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="q-figure"
            key={asset.id}
            src={asset.url!}
            alt="题目配图"
          />
        ))}

      {question.figureSvg && (
        // data URI SVG 无法交给 next/image 优化，这里用原生 img 并提供 alt。
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="q-figure"
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(question.figureSvg)}`}
          alt="题目配图"
        />
      )}

      {hasOptions ? (
        <div className="options">
          {question.options!.map((option) => (
            <label className="option" key={option.key}>
              <input
                type={isMultiChoice ? "checkbox" : "radio"}
                name={isMultiChoice ? undefined : question.id}
                value={option.key}
                checked={
                  isMultiChoice ? selectedKeys.has(option.key) : answer === option.key
                }
                disabled={disabled}
                onChange={(event) => {
                  if (!isMultiChoice) {
                    onAnswerChange(option.key);
                    return;
                  }
                  const next = new Set(selectedKeys);
                  if (event.target.checked) next.add(option.key);
                  else next.delete(option.key);
                  onAnswerChange([...next].sort().join(""));
                }}
              />
              <span>
                {option.key}. <RichQuestionText text={option.text} />
              </span>
            </label>
          ))}
        </div>
      ) : (
        <input
          className="input q-input"
          value={answer}
          disabled={disabled}
          onChange={(event) => onAnswerChange(event.target.value)}
          placeholder={placeholder}
        />
      )}

      {actions && <div className="q-actions">{actions}</div>}
      {result}
    </div>
  );
}
