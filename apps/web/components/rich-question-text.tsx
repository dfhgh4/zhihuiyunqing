"use client";

import { useMemo } from "react";
import katex from "katex";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMath(expression: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expression, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "html",
    });
  } catch {
    return escapeHtml(expression);
  }
}

/**
 * 题干/选项/解析的统一渲染器：纯文本 + $行内公式$ + $$独立公式$$。
 * 不解析 HTML，避免导入内容变成注入入口。
 */
export function RichQuestionText({
  text,
  className,
  block = false,
}: {
  text: string;
  className?: string;
  block?: boolean;
}) {
  const html = useMemo(() => {
    const source = text ?? "";
    const pattern = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
    const parts: string[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const before = source.slice(lastIndex, match.index);
      if (before) parts.push(escapeHtml(before).replace(/\n/g, "<br/>"));
      const token = match[0];
      if (token.startsWith("$$")) {
        parts.push(renderMath(token.slice(2, -2), true));
      } else {
        parts.push(renderMath(token.slice(1, -1), false));
      }
      lastIndex = match.index + token.length;
    }
    const rest = source.slice(lastIndex);
    if (rest) parts.push(escapeHtml(rest).replace(/\n/g, "<br/>"));
    return parts.join("");
  }, [text]);

  const Tag = block ? "div" : "span";
  return (
    <Tag
      className={className}
      // 内容已转义，公式由 KaTeX 生成；不渲染用户 HTML。
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
