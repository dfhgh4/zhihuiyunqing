import { apiHandler, ok } from "@/lib/http";
import { getCalibrationQuestions } from "@/lib/practice";
import { requireSession } from "@/lib/auth";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    await requireSession();
    const questions = await getCalibrationQuestions(5);
    return ok({ questions }, requestId);
  });
}
