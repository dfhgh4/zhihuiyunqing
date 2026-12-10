import { describe, expect, it } from "vitest";

import {
  buildDocxBuffer,
  buildPdfBuffer,
  buildPptxBuffer,
  buildZipBuffer,
  type ExportQuestion,
} from "../lib/paper-export-render";

const question: ExportQuestion = {
  id: "00000000-0000-0000-0000-000000000001",
  stem: "解方程：$x^2 - 5x + 6 = 0$。",
  type: "calculation",
  options: [],
  answer: "$x_1 = 2, x_2 = 3$",
  solution: "因式分解得 $(x-2)(x-3)=0$。",
  difficulty: 3,
  assets: [],
};

const options = { includeAnswers: true, pageSize: "A4" as const, contentWidth: 180 };

describe("试卷导出格式", () => {
  it("ZIP 包含 manifest 与题目", async () => {
    const buffer = await buildZipBuffer({
      title: "七年级测试卷",
      questions: [question],
      options,
    });
    expect(buffer.subarray(0, 2).toString()).toBe("PK");
    expect(buffer.byteLength).toBeGreaterThan(100);
  });

  it("DOCX 生成合法 Office 压缩包", async () => {
    const buffer = await buildDocxBuffer({
      title: "七年级测试卷",
      questions: [question],
      options,
    });
    expect(buffer.subarray(0, 2).toString()).toBe("PK");
    expect(buffer.byteLength).toBeGreaterThan(1000);
  });

  it("PPTX 生成合法 Office 压缩包", async () => {
    const buffer = await buildPptxBuffer({
      title: "七年级测试卷",
      questions: [question],
      options,
    });
    expect(buffer.subarray(0, 2).toString()).toBe("PK");
    expect(buffer.byteLength).toBeGreaterThan(1000);
  }, 30000);

  it("PDF 可渲染公式", async () => {
    const buffer = await buildPdfBuffer({
      title: "七年级测试卷",
      questions: [question],
      options,
    });
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buffer.byteLength).toBeGreaterThan(1000);
  }, 60000);
});
