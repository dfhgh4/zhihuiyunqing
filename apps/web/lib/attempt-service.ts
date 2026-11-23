import { and, eq } from "drizzle-orm";

import { attempts, type RuntimeTransaction, type TenantContext } from "@k12/db";
import { AppError, gradeAnswer } from "@k12/domain";

import { recomputeMasteryForQuestion } from "./mastery-service";
import { getQuestionForGrading } from "./practice";
import { completeReviewTask, ensureReviewTaskForAttempt } from "./review-service";

export type CreateAttemptInput = {
  questionId: string;
  answer: string;
  clientAttemptId?: string;
  durationMs?: number;
  assignmentId?: string | null;
  reviewTaskId?: string | null;
  hintsUsed?: number;
  context: "personal" | "diagnostic" | "practice" | "assignment" | "review";
};

export type CreateAttemptResult = {
  attempt: typeof attempts.$inferSelect;
  duplicate: boolean;
  question: Awaited<ReturnType<typeof getQuestionForGrading>>;
  isCorrect: boolean;
  score: number | null;
};

/**
 * 判分并写入 attempt；clientAttemptId 存在时保证幂等。
 * 掌握度重算与 attempt 写入在同一个事务内完成。
 */
export async function createGradedAttempt(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: CreateAttemptInput,
): Promise<CreateAttemptResult> {
  const question = await getQuestionForGrading(input.questionId, ctx);
  const graded = gradeAnswer(question, input.answer);

  if (graded.isCorrect === null) {
    throw new AppError(
      "VALIDATION_ERROR",
      "该题暂不支持自动判分，请提交可自动判分的客观题",
      400,
    );
  }

  if (input.clientAttemptId) {
    const [existing] = await tx
      .select()
      .from(attempts)
      .where(
        and(
          eq(attempts.orgId, ctx.orgId),
          eq(attempts.userId, ctx.userId),
          eq(attempts.clientAttemptId, input.clientAttemptId),
        ),
      )
      .limit(1);
    if (existing) {
      return {
        attempt: existing,
        duplicate: true,
        question,
        isCorrect: graded.isCorrect,
        score: graded.score,
      };
    }
  }

  const now = new Date();
  const [created] = await tx
    .insert(attempts)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      questionId: question.id,
      assignmentId: input.assignmentId ?? null,
      context: input.context,
      clientAttemptId: input.clientAttemptId ?? null,
      answer: { value: input.answer },
      isCorrect: graded.isCorrect,
      score: graded.score === null ? null : String(graded.score),
      gradingMethod: graded.method,
      gradedAt: now.toISOString(),
      durationMs: input.durationMs ?? null,
      hintsUsed: input.hintsUsed ?? 0,
    })
    .onConflictDoNothing()
    .returning();

  if (!created) {
    const [existing] = await tx
      .select()
      .from(attempts)
      .where(
        and(
          eq(attempts.orgId, ctx.orgId),
          eq(attempts.userId, ctx.userId),
          eq(attempts.clientAttemptId, input.clientAttemptId ?? ""),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new AppError("CONFLICT", "答题记录冲突，请重试", 409);
    }
    return {
      attempt: existing,
      duplicate: true,
      question,
      isCorrect: graded.isCorrect,
      score: graded.score,
    };
  }

  await recomputeMasteryForQuestion(tx, ctx, question.id, now);

  if (input.context === "review") {
    if (input.reviewTaskId) {
      const hints = input.hintsUsed ?? 0;
      try {
        await completeReviewTask(tx, ctx, {
          taskId: input.reviewTaskId,
          outcome: graded.isCorrect
            ? hints > 0
              ? "hinted_correct"
              : "independent_correct"
            : "incorrect",
          attemptId: created.id,
          now,
        });
      } catch (error) {
        // 任务已被另一次提交完成时，不影响本次作答落库。
        if (!(error instanceof AppError && error.code === "NOT_FOUND")) {
          throw error;
        }
      }
    }
  } else if (input.context !== "diagnostic") {
    await ensureReviewTaskForAttempt(tx, ctx, question.id, created.id, now);
  }

  return {
    attempt: created,
    duplicate: false,
    question,
    isCorrect: graded.isCorrect,
    score: graded.score,
  };
}
