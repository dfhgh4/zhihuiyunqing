import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";

import { questions } from "@k12/db";

/**
 * 学生可见题目门禁。
 *
 * - taxonomy：数学既有教研基线，G0-2 已抽样复核；在 R1-5 完成全量审核前，
 *   保留 draft/published 的只读白名单，避免打断现有数学闭环。
 * - 其他来源（imported/livebook/manual）：必须已发布、已核验且有审核人记录。
 *
 * 该条件同时用于练习取题、校准题、诊断补测与作业选题，避免不同入口口径不一致。
 */
export function studentVisibleQuestionCondition() {
  return or(
    and(
      eq(questions.source, "taxonomy"),
      inArray(questions.status, ["draft", "published"]),
    ),
    and(
      ne(questions.source, "taxonomy"),
      eq(questions.status, "published"),
      eq(questions.verified, true),
      isNotNull(questions.verifiedBy),
    ),
  );
}
