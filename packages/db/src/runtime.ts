import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as relations from "./relations";
import * as schema from "./schema";

const runtimeUrl =
  process.env.DATABASE_URL_RUNTIME ??
  "postgres://k12_app:k12_app_dev_password@localhost:55432/k12";

const contentUrl =
  process.env.DATABASE_URL_CONTENT ??
  "postgres://k12_content:k12_content_dev_password@localhost:55432/k12";

/** 业务 API 连接：登录角色 k12_app，成员属于 app_runtime，受 RLS 约束。 */
export const runtimeClient = postgres(runtimeUrl, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
});

/** 内容服务连接：只读内容表，BYPASSRLS，用于读取 draft 题库与图谱。 */
export const contentClient = postgres(contentUrl, {
  max: 5,
  idle_timeout: 20,
  connect_timeout: 10,
});

export const runtimeDb = drizzle(runtimeClient, {
  schema: { ...schema, ...relations },
});

export const contentDb = drizzle(contentClient, {
  schema: { ...schema, ...relations },
});

export type TenantContext = {
  orgId: string;
  userId: string;
  role: string;
  requestId?: string;
};

export type RuntimeTransaction = Parameters<
  Parameters<typeof runtimeDb.transaction>[0]
>[0];

async function applyContext(
  tx: RuntimeTransaction,
  input: { orgId: string; userId: string; role: string },
): Promise<void> {
  await tx.execute(sql`
    select
      set_config('app.org_id', ${input.orgId}, true),
      set_config('app.user_id', ${input.userId}, true),
      set_config('app.user_role', ${input.role}, true)
  `);
}

/**
 * 在一个事务内设置租户上下文并执行回调。
 * set_config(..., true) 是事务级设置，事务结束自动清空，避免连接池串租户。
 */
export async function withTenant<T>(
  ctx: TenantContext,
  fn: (tx: RuntimeTransaction) => Promise<T>,
): Promise<T> {
  return runtimeDb.transaction(async (tx) => {
    await applyContext(tx, ctx);
    return fn(tx);
  });
}

/** 仅有登录用户、尚未选定工作区时使用（RLS 只允许本人 membership/session 行）。 */
export async function withUser<T>(
  userId: string,
  fn: (tx: RuntimeTransaction) => Promise<T>,
): Promise<T> {
  return runtimeDb.transaction(async (tx) => {
    await applyContext(tx, { orgId: "", userId, role: "" });
    return fn(tx);
  });
}
