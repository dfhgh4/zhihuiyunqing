import { describe, expect, it } from "vitest";

import { gradeAnswer, normalizeAnswerText } from "../src/grading";

describe("gradeAnswer", () => {
  it("判分数值填空，接受分数与小数等价", () => {
    const question = {
      id: "q1",
      type: "fill_blank",
      answer: { value: "-3/4" },
    };
    expect(gradeAnswer(question, "-0.75").isCorrect).toBe(true);
    expect(gradeAnswer(question, "-3/4").isCorrect).toBe(true);
    expect(gradeAnswer(question, "-0.5").isCorrect).toBe(false);
  });

  it("判分单选题", () => {
    const question = {
      id: "q2",
      type: "single_choice",
      answer: { value: "A" },
      options: [
        { key: "A", text: "4" },
        { key: "B", text: "2" },
      ],
    };
    expect(gradeAnswer(question, "a").isCorrect).toBe(true);
    expect(gradeAnswer(question, "B").isCorrect).toBe(false);
  });

  it("判分多选题：全对才对，少选/多选/错选均判错", () => {
    const question = {
      id: "q2m",
      type: "multi_choice",
      answer: { value: "AC" },
      options: [
        { key: "A", text: "1" },
        { key: "B", text: "2" },
        { key: "C", text: "3" },
      ],
    };
    expect(gradeAnswer(question, "AC").isCorrect).toBe(true);
    expect(gradeAnswer(question, "CA").isCorrect).toBe(true);
    expect(gradeAnswer(question, "A").isCorrect).toBe(false);
    expect(gradeAnswer(question, "ABC").isCorrect).toBe(false);
    expect(gradeAnswer(question, "AB").isCorrect).toBe(false);
  });

  it("多选题支持 accept 备选组合", () => {
    const question = {
      id: "q2ma",
      type: "multi_choice",
      answer: { value: "AC", accept: ["BD"] },
    };
    expect(gradeAnswer(question, "BD").isCorrect).toBe(true);
    expect(gradeAnswer(question, "DB").isCorrect).toBe(true);
    expect(gradeAnswer(question, "AD").isCorrect).toBe(false);
  });

  it("支持 accept 备选答案", () => {
    const question = {
      id: "q3",
      type: "fill_blank",
      answer: { value: "3ab", accept: ["3ba", "3*a*b"] },
    };
    expect(gradeAnswer(question, "3*a*b").isCorrect).toBe(true);
    expect(gradeAnswer(question, "3ab").isCorrect).toBe(true);
    expect(gradeAnswer(question, "3a+b").isCorrect).toBe(false);
  });

  it("简答题不自动判分", () => {
    const question = {
      id: "q4",
      type: "short_answer",
      answer: { value: "a+b=b+a" },
    };
    const result = gradeAnswer(question, "a+b=b+a");
    expect(result.isCorrect).toBeNull();
    expect(result.score).toBeNull();
    expect(result.method).toBeNull();
  });

  it("全角字符与空格归一化", () => {
    expect(normalizeAnswerText("　Ａ ＋ Ｂ　")).toBe("a+b");
  });
});
