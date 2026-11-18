import { withTenant, type RuntimeTransaction, type TenantContext } from "@k12/db";

import { requireSession } from "./auth";

export async function withSessionTenant<T>(
  fn: (ctx: TenantContext, tx: RuntimeTransaction) => Promise<T>,
): Promise<T> {
  const session = await requireSession();
  const ctx: TenantContext = {
    orgId: session.orgId,
    userId: session.userId,
    role: session.role,
  };
  return withTenant(ctx, (tx) => fn(ctx, tx));
}
