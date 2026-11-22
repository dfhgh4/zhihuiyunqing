import { afterEach, describe, expect, it } from "vitest";

import {
  isOpenmaicGenerationEnabled,
  isSubjectEnabled,
} from "../lib/features";

const saved = {
  chinese: process.env.FEATURE_SUBJECT_CHINESE,
  physics: process.env.FEATURE_SUBJECT_PHYSICS,
  chemistry: process.env.FEATURE_SUBJECT_CHEMISTRY,
  geography: process.env.FEATURE_SUBJECT_GEOGRAPHY,
  openmaic: process.env.FEATURE_OPENMAIC_GENERATION,
};

afterEach(() => {
  if (saved.chinese === undefined) delete process.env.FEATURE_SUBJECT_CHINESE;
  else process.env.FEATURE_SUBJECT_CHINESE = saved.chinese;
  if (saved.physics === undefined) delete process.env.FEATURE_SUBJECT_PHYSICS;
  else process.env.FEATURE_SUBJECT_PHYSICS = saved.physics;
  if (saved.chemistry === undefined) delete process.env.FEATURE_SUBJECT_CHEMISTRY;
  else process.env.FEATURE_SUBJECT_CHEMISTRY = saved.chemistry;
  if (saved.geography === undefined) delete process.env.FEATURE_SUBJECT_GEOGRAPHY;
  else process.env.FEATURE_SUBJECT_GEOGRAPHY = saved.geography;
  if (saved.openmaic === undefined) delete process.env.FEATURE_OPENMAIC_GENERATION;
  else process.env.FEATURE_OPENMAIC_GENERATION = saved.openmaic;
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
    delete process.env.FEATURE_SUBJECT_GEOGRAPHY;
    expect(isSubjectEnabled("geography")).toBe(false);
  });

  it("其他学科按各自的 FEATURE_SUBJECT_* 开关启用", () => {
    delete process.env.FEATURE_SUBJECT_CHINESE;
    delete process.env.FEATURE_SUBJECT_GEOGRAPHY;
    expect(isSubjectEnabled("chinese")).toBe(false);
    expect(isSubjectEnabled("geography")).toBe(false);

    process.env.FEATURE_SUBJECT_CHINESE = "true";
    process.env.FEATURE_SUBJECT_GEOGRAPHY = "1";
    expect(isSubjectEnabled("chinese")).toBe(true);
    expect(isSubjectEnabled("geography")).toBe(true);
  });
});

describe("isOpenmaicGenerationEnabled", () => {
  it("默认关闭", () => {
    delete process.env.FEATURE_OPENMAIC_GENERATION;
    expect(isOpenmaicGenerationEnabled()).toBe(false);
  });

  it("仅 true / 1 视为开启", () => {
    process.env.FEATURE_OPENMAIC_GENERATION = "true";
    expect(isOpenmaicGenerationEnabled()).toBe(true);
    process.env.FEATURE_OPENMAIC_GENERATION = "1";
    expect(isOpenmaicGenerationEnabled()).toBe(true);
    process.env.FEATURE_OPENMAIC_GENERATION = "yes";
    expect(isOpenmaicGenerationEnabled()).toBe(false);
  });
});
