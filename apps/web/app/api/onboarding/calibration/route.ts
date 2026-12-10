import { AppError } from "@k12/domain";

import { apiHandler, ok } from "@/lib/http";
import { isSubjectEnabled } from "@/lib/features";
import { getCalibrationQuestions } from "@/lib/practice";
import { requireSession } from "@/lib/auth";

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const subjectId = new URL(request.url).searchParams.get("subject") ?? "math";
    if (!isSubjectEnabled(subjectId)) {
      throw new AppError("FORBIDDEN", "该学科尚未开放", 403);
    }
    const questions = await getCalibrationQuestions(
      5,
      subjectId,
      session.user.gradeLevel,
    );
    return ok({ questions }, requestId);
  });
}
