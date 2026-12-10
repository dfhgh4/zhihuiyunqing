import { describe, expect, it } from "vitest";

import {
  gradeLabel,
  gradeStage,
  matchesGradeScope,
  parseGradeLevel,
} from "../lib/grades";

describe("学习年级", () => {
  it("按学段生成可读标签", () => {
    expect(gradeLabel(1)).toBe("一年级");
    expect(gradeLabel(7)).toBe("七年级");
    expect(gradeLabel(10)).toBe("高一");
    expect(gradeLabel(13)).toBe("高三（选必二）");
    expect(gradeStage(6)).toBe("小学");
    expect(gradeStage(9)).toBe("初中");
    expect(gradeStage(12)).toBe("高中");
  });

  it("只接受 1-12 的年级参数", () => {
    expect(parseGradeLevel("7")).toBe(7);
    expect(parseGradeLevel("all")).toBeNull();
    expect(parseGradeLevel("0")).toBeNull();
    expect(parseGradeLevel("13")).toBeNull();
  });

  it("初中按精确年级匹配，高中覆盖全部高中内容", () => {
    expect(matchesGradeScope(7, 7)).toBe(true);
    expect(matchesGradeScope(8, 7)).toBe(false);
    expect(matchesGradeScope(10, 11)).toBe(true);
    expect(matchesGradeScope(13, 10)).toBe(true);
    expect(matchesGradeScope(9, 10)).toBe(false);
    expect(matchesGradeScope(9, null)).toBe(true);
  });
});
