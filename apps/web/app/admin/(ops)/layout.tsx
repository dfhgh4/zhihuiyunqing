import type { ReactNode } from "react";

import { requireOrgAdmin } from "@/lib/portal-access";

export default async function AdminOperationsLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireOrgAdmin();
  return children;
}
