export type ContentVersionTransitionMode = "continue" | "force";

export type TaskVersionDecision = {
  action: "keep" | "move";
  pin: boolean;
  reason: string;
};

/**
 * 版本切换规则（PRD §8.5）：
 * - 已开始（in_progress / completed）的任务继续旧版本，并标记 version_pinned；
 * - 未开始（pending / skipped）的任务自动指向新版本；
 * - 教师强制切换时全部指向新版本。
 */
export function decideTaskVersionTransition(input: {
  taskStatus: string;
  mode: ContentVersionTransitionMode;
}): TaskVersionDecision {
  if (input.mode === "force") {
    return { action: "move", pin: false, reason: "teacher_force_switch" };
  }

  if (input.taskStatus === "in_progress" || input.taskStatus === "completed") {
    return { action: "keep", pin: true, reason: "continue_old_version" };
  }

  return { action: "move", pin: false, reason: "auto_new_version" };
}

export function isStartedTaskStatus(status: string): boolean {
  return status === "in_progress" || status === "completed";
}
