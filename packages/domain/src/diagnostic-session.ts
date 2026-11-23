export const SESSION_MAX_ITEMS = 12;
export const SESSION_MAX_TARGETS = 2;
export const SESSION_MAX_PREREQ_DEPTH = 2;
export const SESSION_PREREQ_BUDGET_RATIO = 0.4;
export const SESSION_MIN_ITEMS = 6;

export type SessionTargetError = "SESSION_TARGET_COUNT" | null;

export function normalizeSessionTargets(ids: readonly string[]): {
  ids: string[];
  error: SessionTargetError;
} {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length < 1 || unique.length > SESSION_MAX_TARGETS) {
    return { ids: [], error: "SESSION_TARGET_COUNT" };
  }
  return { ids: unique, error: null };
}

/** 回溯题最多占总题量的 40%，避免目标知识点题量不足。 */
export function prerequisiteBudget(maxItems: number): number {
  const normalized = Math.max(1, Math.min(SESSION_MAX_ITEMS, maxItems));
  return Math.floor(normalized * SESSION_PREREQ_BUDGET_RATIO);
}

export type SessionTerminationReason =
  | "max_items"
  | "evidence_sufficient"
  | "no_more_questions"
  | "student_finished"
  | "content_unavailable";

export type SessionNextAction = {
  action: "ask_prerequisite" | "ask_target" | "finish";
  nextDepth: number;
  terminationReason?: SessionTerminationReason;
};

export type SessionDecisionInput = {
  answeredCount: number;
  maxItems: number;
  prerequisiteItems: number;
  lastAnswerCorrect: boolean;
  lastDepth: number;
  hasHardPrerequisiteQuestion: boolean;
  allTargetsHaveEvidence: boolean;
};

/**
 * 会话推进规则：
 * - 达到最大题数 -> 结束；
 * - 目标知识点都有最小证据且已答满最小题量 -> 提前结束；
 * - 答错且深度未到 2 层、有 hard 前置题、回溯预算未用完 -> 补测前置；
 * - 其余情况继续目标知识点题。
 */
export function decideNextSessionAction(
  input: SessionDecisionInput,
): SessionNextAction {
  const maxItems = Math.max(
    1,
    Math.min(SESSION_MAX_ITEMS, Math.floor(input.maxItems)),
  );

  if (input.answeredCount >= maxItems) {
    return { action: "finish", nextDepth: 0, terminationReason: "max_items" };
  }

  const minItems = Math.min(SESSION_MIN_ITEMS, maxItems);
  if (input.allTargetsHaveEvidence && input.answeredCount >= minItems) {
    return {
      action: "finish",
      nextDepth: 0,
      terminationReason: "evidence_sufficient",
    };
  }

  if (
    !input.lastAnswerCorrect &&
    input.lastDepth < SESSION_MAX_PREREQ_DEPTH &&
    input.hasHardPrerequisiteQuestion &&
    input.prerequisiteItems < prerequisiteBudget(maxItems)
  ) {
    return {
      action: "ask_prerequisite",
      nextDepth: input.lastDepth + 1,
    };
  }

  return { action: "ask_target", nextDepth: 0 };
}

export type SessionMasteryState =
  | "insufficient_evidence"
  | "needs_support"
  | "learning"
  | "provisional_mastered";

export function sessionMasteryState(
  correct: number,
  answered: number,
): SessionMasteryState {
  if (answered < 2) return "insufficient_evidence";
  const ratio = correct / answered;
  if (ratio < 0.45) return "needs_support";
  if (ratio < 0.75) return "learning";
  return "provisional_mastered";
}

export function sessionStateLabel(state: SessionMasteryState): string {
  switch (state) {
    case "insufficient_evidence":
      return "证据不足";
    case "needs_support":
      return "待巩固";
    case "learning":
      return "学习中";
    case "provisional_mastered":
      return "暂定掌握";
  }
}

export function sessionCoverageNote(depthReached: number): string {
  if (depthReached <= 0) return "本次诊断未回溯到前置知识点，覆盖范围有限。";
  if (depthReached === 1) return "本次诊断覆盖到第 1 层前置知识点，更深层未测。";
  return "本次诊断覆盖到第 2 层前置知识点，更深层未测。";
}
