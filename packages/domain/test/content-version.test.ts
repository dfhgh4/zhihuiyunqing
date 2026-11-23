import { describe, expect, it } from "vitest";

import {
  decideTaskVersionTransition,
  isStartedTaskStatus,
} from "../src/content-version";

describe("decideTaskVersionTransition", () => {
  it("已开始的版本继续学完并锁定版本", () => {
    expect(
      decideTaskVersionTransition({ taskStatus: "in_progress", mode: "continue" }),
    ).toEqual({
      action: "keep",
      pin: true,
      reason: "continue_old_version",
    });
    expect(
      decideTaskVersionTransition({ taskStatus: "completed", mode: "continue" })
        .action,
    ).toBe("keep");
  });

  it("未开始的任务自动指向新版本", () => {
    expect(
      decideTaskVersionTransition({ taskStatus: "pending", mode: "continue" }),
    ).toEqual({
      action: "move",
      pin: false,
      reason: "auto_new_version",
    });
  });

  it("教师强制切换时全部指向新版本", () => {
    expect(
      decideTaskVersionTransition({ taskStatus: "in_progress", mode: "force" }),
    ).toEqual({
      action: "move",
      pin: false,
      reason: "teacher_force_switch",
    });
  });
});

describe("isStartedTaskStatus", () => {
  it("只把进行中和已完成视为已开始", () => {
    expect(isStartedTaskStatus("in_progress")).toBe(true);
    expect(isStartedTaskStatus("completed")).toBe(true);
    expect(isStartedTaskStatus("pending")).toBe(false);
    expect(isStartedTaskStatus("skipped")).toBe(false);
  });
});
