import type { ReactNode } from "react";

import { requirePortalAccess } from "@/lib/portal-access";

export default async function InternalLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requirePortalAccess("internal");
  return children;
}
