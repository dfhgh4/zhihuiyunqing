import { sql } from "drizzle-orm";

import type { RuntimeTransaction } from "@k12/db";

/**
 * 在租户事务内写审计；org_id/actor_id 由数据库从会话上下文读取，
 * 调用方不能伪造。
 */
export async function writeAudit(
  tx: RuntimeTransaction,
  action: string,
  targetType: string,
  targetId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await tx.execute(
    sql`select app_write_audit(${action}, ${targetType}, ${targetId}, null, ${JSON.stringify(after)}::jsonb)`,
  );
}
