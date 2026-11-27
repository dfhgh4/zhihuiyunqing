import type { ReactNode } from "react";

import { requirePortalAccess } from "@/lib/portal-access";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requirePortalAccess("admin");
  return children;
}
