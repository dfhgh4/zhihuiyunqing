import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";

import { questions } from "@k12/db";
import { licenseStatusesForScope } from "@k12/domain";

/**
 * 学生可见题目门禁。
 *
 * - taxonomy：数学既有教研基线；在 R1-5 完成全量审核前，保留 draft/published 的只读白名单。
 * - 其他来源（imported/livebook/manual）：必须已发布、已核验且有审核人记录。
 * - 所有来源都必须通过授权状态检查（商业形态不接受非商业授权）。
 */
export function studentVisibleQuestionCondition() {
  const licenseStatuses = licenseStatusesForScope(
    process.env.CONTENT_USAGE_SCOPE ?? "personal",
  );

  return or(
    and(
      eq(questions.source, "taxonomy"),
      inArray(questions.status, ["draft", "published"]),
      inArray(questions.licenseStatus, licenseStatuses),
    ),
    and(
      ne(questions.source, "taxonomy"),
      eq(questions.status, "published"),
      eq(questions.verified, true),
      isNotNull(questions.verifiedBy),
      inArray(questions.licenseStatus, licenseStatuses),
    ),
  );
}
