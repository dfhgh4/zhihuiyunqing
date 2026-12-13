/**
 * 数据库客户端（重建版本）。
 *
 * - db：应用运行时角色（DATABASE_URL_RUNTIME），受 RLS 约束；
 * - contentDb：内容服务角色（DATABASE_URL_CONTENT，BYPASSRLS），用于读取 draft 内容；
 * - queryClient：所有者连接（DATABASE_URL），用于原始 SQL、worker 与系统任务；
 * - withTenant：在事务内设置 app.org_id / app.user_id / app.user_role 会话变量。
 */
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const ownerUrl = process.env.DATABASE_URL ?? "";
const runtimeUrl = process.env.DATABASE_URL_RUNTIME ?? ownerUrl;
const contentUrl = process.env.DATABASE_URL_CONTENT ?? ownerUrl;

export const queryClient = postgres(ownerUrl, { max: 10 });
const runtimeClient = postgres(runtimeUrl, { max: 10 });
const contentClient = postgres(contentUrl, { max: 5 });

export const db = drizzle(runtimeClient, { schema });
export const contentDb = drizzle(contentClient, { schema });

export type TenantContext = {
  orgId: string;
  userId: string;
  role: string;
  requestId?: string;
};

export type RuntimeTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

export async function withTenant<T>(
  ctx: TenantContext,
  fn: (tx: RuntimeTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${ctx.orgId}, true), set_config('app.user_id', ${ctx.userId}, true), set_config('app.user_role', ${ctx.role}, true)`,
    );
    return fn(tx);
  });
}
