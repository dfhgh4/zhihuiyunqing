import { getStudentDataExport } from "@/lib/parent-export-service";
import { apiHandler } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async () => {
    const { id } = await context.params;
    const data = await withSessionTenant(async (ctx, tx) =>
      getStudentDataExport(tx, ctx, id),
    );
    return new Response(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="student-${id}-data.json"`,
        "cache-control": "no-store",
      },
    });
  });
}
