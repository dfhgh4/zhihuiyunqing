import { redirect } from "next/navigation";

import { getSession, listWorkspaces, type AuthSession } from "./auth";
import { canEnterAdmin, canEnterTeacher } from "./portals";

export type PortalAccessTarget = "teacher" | "admin" | "internal";

type Workspace = Awaited<ReturnType<typeof listWorkspaces>>[number];

export type PortalAccessResult = {
  session: AuthSession;
  workspace: Workspace;
};

/**
 * 服务端路由守卫：未登录跳登录页，工作区身份不匹配跳 403。
 * 页面级 API 权限仍然由各接口自己校验，这里只阻止无权页面被渲染。
 */
export async function requirePortalAccess(
  portal: PortalAccessTarget,
): Promise<PortalAccessResult> {
  const session = await getSession();
  if (!session) redirect("/login");

  const workspaces = await listWorkspaces(session.userId);
  const workspace = workspaces.find((item) => item.id === session.orgId);
  const allowed =
    portal === "internal"
      ? ["owner", "admin", "content_editor"].includes(session.role)
      : portal === "teacher"
        ? canEnterTeacher(session.role, workspace?.type)
        : canEnterAdmin(session.role, workspace?.type);

  if (!workspace || !allowed) {
    redirect("/403");
  }

  return { session, workspace };
}

/** 机构运营页面的硬守卫：内容编辑与普通教师都不能进入。 */
export async function requireOrgAdmin(): Promise<PortalAccessResult> {
  const result = await requirePortalAccess("admin");
  if (!["owner", "admin"].includes(result.session.role)) {
    redirect("/403");
  }
  return result;
}
