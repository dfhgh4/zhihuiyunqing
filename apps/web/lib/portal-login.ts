import { canEnterAdmin, canEnterTeacher } from "./portals";

export type LoginPortal = "student" | "parent" | "teacher" | "admin";
export type OtpChannel = "email" | "phone";

export type PortalMe = {
  activeOrgId: string;
  role: string;
  workspaces: Array<{ id: string; type: string; role: string }>;
};

export type PortalDestination =
  | { ok: true; path: string; switchTo?: string }
  | { ok: false; error: string };

export const PORTAL_HOME: Record<LoginPortal, string> = {
  student: "/student",
  parent: "/parent",
  teacher: "/teacher",
  admin: "/admin",
};

export const PORTAL_DENIED_MESSAGE: Record<LoginPortal, string> = {
  student: "",
  parent: "",
  teacher: "这个账号暂时无法进入教师端，请返回登录入口重试。",
  admin: "这个账号没有机构后台权限。仅机构所有者、管理员和内容编辑可以进入。",
};

export function normalizePhone(value: string): string {
  return value.replace(/[\s-]/g, "");
}

export function isValidSubject(channel: OtpChannel, value: string): boolean {
  if (channel === "email") {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  }
  return /^\+?\d{6,20}$/.test(normalizePhone(value));
}

/**
 * 学员端优先学校工作区，其次是个人空间；
 * 教师与机构后台需要对应身份与机构类型，找不到时返回需要切换的工作区或拒绝原因。
 * 家长端依赖孩子授权，由登录页单独处理。
 */
export function pickPortalDestination(
  portal: Exclude<LoginPortal, "parent">,
  me: PortalMe,
): PortalDestination {
  const preferredTypes =
    portal === "admin" ? ["school", "training", "internal"] : ["school", "training"];
  const active = me.workspaces.find((item) => item.id === me.activeOrgId);

  if (portal === "student") {
    if (active?.role === "student" && preferredTypes.includes(active.type)) {
      return { ok: true, path: PORTAL_HOME.student };
    }
    const school = me.workspaces.find(
      (item) => item.role === "student" && preferredTypes.includes(item.type),
    );
    if (school) {
      return { ok: true, path: PORTAL_HOME.student, switchTo: school.id };
    }
    return { ok: true, path: PORTAL_HOME.student };
  }

  const allowed = portal === "teacher" ? canEnterTeacher : canEnterAdmin;

  if (active && allowed(active.role, active.type) && preferredTypes.includes(active.type)) {
    return { ok: true, path: PORTAL_HOME[portal] };
  }

  const institution = me.workspaces.find(
    (item) => preferredTypes.includes(item.type) && allowed(item.role, item.type),
  );
  if (institution) {
    return { ok: true, path: PORTAL_HOME[portal], switchTo: institution.id };
  }

  // 独立教师：没有机构时也可以进入教师端，先在个人空间创建机构工作区。
  if (portal === "teacher" && active && allowed(active.role, active.type)) {
    return { ok: true, path: PORTAL_HOME.teacher };
  }

  return { ok: false, error: PORTAL_DENIED_MESSAGE[portal] };
}
