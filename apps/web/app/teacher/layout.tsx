import type { ReactNode } from "react";

import { requirePortalAccess } from "@/lib/portal-access";

export default async function TeacherLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requirePortalAccess("teacher");
  return children;
}
