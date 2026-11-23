import { describe, expect, it } from "vitest";

import { hintLevelLabel, normalizeQuestionHints } from "../src/hints";

describe("normalizeQuestionHints", () => {
  it("没有配置时返回两级兜底提示，且不泄露答案", () => {
    const hints = normalizeQuestionHints([], "光的反射定律");
    expect(hints).toHaveLength(2);
    expect(hints[0]).toContain("光的反射定律");
    expect(hints[1]).toContain("已知条件");
  });

  it("支持字符串与对象两种配置", () => {
    const hints = normalizeQuestionHints(
      ["先画法线", { level: 2, text: "比较入射角和反射角" }],
      "光的反射定律",
    );
    expect(hints[0]).toBe("先画法线");
    expect(hints[1]).toBe("比较入射角和反射角");
  });

  it("只配置一级时第二级使用兜底", () => {
    const hints = normalizeQuestionHints(["先看单位"], "速度");
    expect(hints[0]).toBe("先看单位");
    expect(hints[1]).toContain("已知条件");
  });
});

describe("hintLevelLabel", () => {
  it("输出提示级别文字", () => {
    expect(hintLevelLabel(0)).toContain("未使用");
    expect(hintLevelLabel(1)).toContain("概念");
    expect(hintLevelLabel(2)).toContain("步骤");
  });
});
