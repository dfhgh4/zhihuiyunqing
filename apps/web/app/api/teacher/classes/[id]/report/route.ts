import { writeAudit } from "@/lib/audit";
import { apiHandler } from "@/lib/http";
import { getClassAnalytics } from "@/lib/teacher-analytics";
import { withSessionTenant } from "@/lib/tenant";

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(rows: unknown[][]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await params;
    const url = new URL(request.url);
    const format = url.searchParams.get("format") ?? "csv";
    if (format !== "csv") {
      return new Response(JSON.stringify({ code: "VALIDATION_ERROR", message: "只支持 csv" }), {
        status: 400,
        headers: { "content-type": "application/json", "x-request-id": requestId },
      });
    }

    const csv = await withSessionTenant(async (ctx, tx) => {
      const analytics = await getClassAnalytics(tx, ctx, id);
      await writeAudit(tx, "class.report.exported", "class", id, {
        format,
        students: analytics.overview.students,
        assignments: analytics.overview.assignments,
        attempts: analytics.overview.attempts,
      });

      const rows: unknown[][] = [
        ["班级", analytics.class.name],
        ["年级", analytics.class.grade],
        ["学生数", analytics.overview.students],
        ["作业数", analytics.overview.assignments],
        ["作答数", analytics.overview.attempts],
        ["错误作答数", analytics.overview.wrongAttempts],
        [],
        ["知识点", "班级平均掌握度"],
      ];
      for (const kp of analytics.knowledgePoints) {
        const scores = analytics.mastery
          .filter((row) => row.kpId === kp.id && row.score !== null)
          .map((row) => row.score as number);
        const average =
          scores.length === 0
            ? ""
            : (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(4);
        rows.push([kp.name, average]);
      }
      rows.push([], ["共性错题", "错误人数", "错误次数", "知识点"]);
      for (const item of analytics.commonMistakes) {
        rows.push([
          item.stem,
          item.wrongStudents,
          item.wrongAttempts,
          item.knowledgePointNames.join(" / "),
        ]);
      }
      return toCsv(rows);
    });

    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="class-${id}.csv"`,
        "x-request-id": requestId,
      },
    });
  });
}
