import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth";

import AdminOverview from "./admin-overview";

export default async function AdminPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role === "content_editor") redirect("/internal/content");
  return <AdminOverview />;
}
