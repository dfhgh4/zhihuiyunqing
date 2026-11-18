import { sql } from "drizzle-orm";

import { db } from "@k12/db";

import { apiHandler, ok } from "@/lib/http";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const started = Date.now();
    let database = "ok";
    try {
      await db.execute(sql`select 1`);
    } catch {
      database = "down";
    }

    return ok(
      {
        status: database === "ok" ? "ok" : "degraded",
        service: "k12-web",
        database,
        latencyMs: Date.now() - started,
        time: new Date().toISOString(),
      },
      requestId,
      database === "ok" ? 200 : 503,
    );
  });
}
