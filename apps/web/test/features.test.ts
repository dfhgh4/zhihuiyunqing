import { afterEach, describe, expect, it } from "vitest";

import { isSubjectEnabled } from "../lib/features";

const saved = {
  physics: process.env.FEATURE_SUBJECT_PHYSICS,
  chemistry: process.env.FEATURE_SUBJECT_CHEMISTRY,
};

afterEach(() => {
  if (saved.physics === undefined) delete process.env.FEATURE_SUBJECT_PHYSICS;
  else process.env.FEATURE_SUBJECT_PHYSICS = saved.physics;
  if (saved.chemistry === undefined) delete process.env.FEATURE_SUBJECT_CHEMISTRY;
  else process.env.FEATURE_SUBJECT_CHEMISTRY = saved.chemistry;
});

describe("isSubjectEnabled", () => {
  it("数学始终启用", () => {
    delete process.env.FEATURE_SUBJECT_PHYSICS;
    delete process.env.FEATURE_SUBJECT_CHEMISTRY;
    expect(isSubjectEnabled("math")).toBe(true);
  });

  it("物理/化学默认关闭", () => {
    delete process.env.FEATURE_SUBJECT_PHYSICS;
    delete process.env.FEATURE_SUBJECT_CHEMISTRY;
    expect(isSubjectEnabled("physics")).toBe(false);
    expect(isSubjectEnabled("chemistry")).toBe(false);
  });

  it("仅 true / 1 视为开启", () => {
    process.env.FEATURE_SUBJECT_PHYSICS = "true";
    process.env.FEATURE_SUBJECT_CHEMISTRY = "1";
    expect(isSubjectEnabled("physics")).toBe(true);
    expect(isSubjectEnabled("chemistry")).toBe(true);

    process.env.FEATURE_SUBJECT_PHYSICS = "0";
    process.env.FEATURE_SUBJECT_CHEMISTRY = "yes";
    expect(isSubjectEnabled("physics")).toBe(false);
    expect(isSubjectEnabled("chemistry")).toBe(false);
  });

  it("未定义开关的其他学科保持关闭", () => {
    expect(isSubjectEnabled("geography")).toBe(false);
  });
});
