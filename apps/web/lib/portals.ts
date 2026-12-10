import type { IconName } from "@/components/icons";

export type PortalId = "student" | "parent" | "teacher" | "admin";

export type NavAccess = {
  roles?: string[];
  orgTypes?: string[];
};

export type PortalNavItem = {
  href: string;
  label: string;
  icon: IconName;
  /** 站外或 API 跳转，使用原生 a 标签。 */
  external?: boolean;
  /** 需要显示未读数的入口。 */
  badge?: "notifications" | "ai";
  access?: NavAccess;
};

export type PortalNavSection = {
  title: string;
  items: PortalNavItem[];
  access?: NavAccess;
};

export type PortalMeta = {
  id: PortalId;
  name: string;
  /** 用于品牌副标题与页头眉标。 */
  tagline: string;
  home: string;
  icon: IconName;
  description: string;
  highlights: string[];
  nav: PortalNavSection[];
  /** 移动端底部导航，按顺序取可见入口。 */
  mobileNav: string[];
};

export const PORTALS: Record<PortalId, PortalMeta> = {
  student: {
    id: "student",
    name: "学员端",
    tagline: "学习空间",
    home: "/student",
    icon: "cap",
    description: "诊断、练习、复习与成长记录",
    highlights: ["单元诊断先判分再找缺口", "练习提示分级，不直接给答案", "每周生成学习成长报告"],
    nav: [
      {
        title: "学习",
        items: [
          { href: "/student", label: "学习首页", icon: "home" },
          { href: "/diagnosis", label: "单元诊断", icon: "target" },
          { href: "/path", label: "学习路径", icon: "route" },
          { href: "/practice", label: "题库练习", icon: "book" },
          { href: "/mistakes", label: "错题本", icon: "layers" },
          { href: "/review", label: "复习中心", icon: "clock" },
        ],
      },
      {
        title: "资源",
        items: [
          { href: "/textbook", label: "教材库", icon: "book" },
          {
            href: "/ai",
            label: "AI 学习空间",
            icon: "spark",
            badge: "ai",
          },
          { href: "/assignments", label: "我的作业", icon: "clipboard" },
        ],
      },
      {
        title: "成长",
        items: [
          { href: "/progress", label: "学情与报告", icon: "trending-up" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
          { href: "/guardian", label: "家长授权", icon: "users" },
          { href: "/settings", label: "账号与设置", icon: "settings" },
        ],
      },
    ],
    mobileNav: ["/student", "/diagnosis", "/practice", "/mistakes", "/progress"],
  },
  parent: {
    id: "parent",
    name: "家长端",
    tagline: "陪伴成长",
    home: "/parent",
    icon: "users",
    description: "查看孩子的学习状态与每周报告",
    highlights: ["只看已授权孩子的数据", "用趋势和习惯代替分数排名", "发现需要陪伴的信号"],
    nav: [
      {
        title: "孩子成长",
        items: [
          { href: "/parent", label: "家长首页", icon: "home" },
          { href: "/parent/children", label: "孩子与授权", icon: "users" },
          { href: "/parent/reports", label: "学习报告", icon: "chart" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
          { href: "/settings", label: "账号与设置", icon: "settings" },
        ],
      },
    ],
    mobileNav: ["/parent", "/parent/reports", "/notifications"],
  },
  teacher: {
    id: "teacher",
    name: "教师端",
    tagline: "教学空间",
    home: "/teacher",
    icon: "clipboard",
    description: "班级、作业、批改与学情分析",
    highlights: ["按班级查看掌握度热力图", "作业发布与批改闭环", "学困生优先，证据驱动"],
    nav: [
      {
        title: "教学",
        items: [
          { href: "/teacher", label: "教师工作台", icon: "home" },
          { href: "/teacher/classes", label: "班级", icon: "users" },
          { href: "/teacher/question-bank", label: "校本题库", icon: "book" },
          { href: "/teacher/assignments", label: "作业", icon: "clipboard" },
          { href: "/teacher/prepare", label: "AI 备课", icon: "spark" },
          { href: "/appeals", label: "内容申诉", icon: "alert" },
        ],
      },
      {
        title: "消息",
        items: [
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
          { href: "/settings", label: "账号与设置", icon: "settings" },
        ],
      },
    ],
    mobileNav: [
      "/teacher",
      "/teacher/classes",
      "/teacher/assignments",
      "/teacher/prepare",
      "/notifications",
    ],
  },
  admin: {
    id: "admin",
    name: "机构后台",
    tagline: "机构运营",
    home: "/admin",
    icon: "shield",
    description: "权益、成员、生命周期与内容教研",
    highlights: ["租户隔离与权益用量透明", "学校生命周期支持 dry-run", "内容审核与发布留痕"],
    nav: [
      {
        title: "机构运营",
        access: { roles: ["owner", "admin"] },
        items: [
          { href: "/admin", label: "机构概览", icon: "home" },
          { href: "/admin/classes", label: "班级管理", icon: "users" },
          { href: "/admin/members", label: "成员管理", icon: "users" },
          { href: "/admin/ai-usage", label: "AI 用量", icon: "chart" },
          { href: "/admin/license", label: "许可与用量", icon: "award" },
          { href: "/admin/exports", label: "数据导出", icon: "chart" },
          { href: "/admin/lifecycle", label: "学校生命周期", icon: "users" },
          { href: "/admin/audit", label: "审计日志", icon: "shield" },
        ],
      },
      {
        title: "内容教研",
        access: { roles: ["owner", "admin", "content_editor"] },
        items: [
          { href: "/internal/content", label: "内容库", icon: "book" },
          { href: "/internal/questions", label: "题目审核", icon: "clipboard" },
          { href: "/internal/questions/imports", label: "试卷导入", icon: "layers" },
          {
            href: "/internal/textbook-mappings",
            label: "教材映射",
            icon: "route",
          },
          { href: "/internal/openmaic", label: "AI 课程生成", icon: "spark" },
        ],
      },
      {
        title: "治理",
        access: { roles: ["owner", "admin", "content_editor"] },
        items: [
          { href: "/appeals", label: "内容申诉", icon: "alert" },
          {
            href: "/admin/jobs",
            label: "任务中心",
            icon: "settings",
            access: { roles: ["owner", "admin"] },
          },
          { href: "/status", label: "系统状态", icon: "settings" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
          { href: "/settings", label: "账号与设置", icon: "settings" },
        ],
      },
    ],
    mobileNav: [
      "/admin",
      "/admin/classes",
      "/admin/members",
      "/admin/ai-usage",
      "/admin/license",
    ],
  },
};

export type PortalNavContext = {
  role: string;
  orgType?: string | null;
  hasGuardian: boolean;
} | null;

function canAccessNav(access: NavAccess | undefined, ctx: PortalNavContext): boolean {
  if (!access || !ctx) return true;
  if (access.roles && !access.roles.includes(ctx.role)) return false;
  if (access.orgTypes && !access.orgTypes.includes(ctx.orgType ?? "")) return false;
  return true;
}

export function canEnterContent(role: string): boolean {
  return ["owner", "admin", "content_editor"].includes(role);
}

export function filterPortalSections(
  portal: PortalId,
  ctx: PortalNavContext,
): PortalNavSection[] {
  if (!ctx) return PORTALS[portal].nav;
  if (portal === "teacher" && !canEnterTeacher(ctx.role, ctx.orgType ?? undefined)) {
    return [];
  }
  if (portal === "admin") {
    const institutionAllowed = canEnterAdmin(
      ctx.role,
      ctx.orgType ?? undefined,
    );
    if (!institutionAllowed && !canEnterContent(ctx.role)) return [];
    const sections = institutionAllowed
      ? PORTALS.admin.nav
      : PORTALS.admin.nav.filter(
          (section) => section.title === "内容教研" || section.title === "治理",
        );
    return sections
      .filter((section) => canAccessNav(section.access, ctx))
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => canAccessNav(item.access, ctx)),
      }))
      .filter((section) => section.items.length > 0);
  }
  return PORTALS[portal].nav
    .filter((section) => canAccessNav(section.access, ctx))
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => canAccessNav(item.access, ctx)),
    }))
    .filter((section) => section.items.length > 0);
}

export function resolveMobileNav(
  portal: PortalId,
  ctx: PortalNavContext,
): PortalNavItem[] {
  const sections = filterPortalSections(portal, ctx);
  const byHref = new Map<string, PortalNavItem>();
  for (const section of sections) {
    for (const item of section.items) byHref.set(item.href, item);
  }
  const configured = PORTALS[portal].mobileNav
    .map((href) => byHref.get(href))
    .filter((item): item is PortalNavItem => Boolean(item));
  if (configured.length > 0) return configured.slice(0, 5);

  return sections
    .flatMap((section) => section.items)
    .filter(
      (item) =>
        !item.external &&
        item.href !== PORTALS[portal].home &&
        !SHARED_PAGES.includes(item.href),
    )
    .slice(0, 4);
}

/** 共享页面：沿用当前工作台外观，避免跳转后身份错乱。 */
const SHARED_PAGES = ["/notifications", "/appeals", "/status", "/settings"];

const STUDENT_PREFIXES = [
  "/student",
  "/diagnosis",
  "/path",
  "/practice",
  "/review",
  "/textbook",
  "/learn",
  "/assignments",
  "/report",
  "/progress",
  "/mistakes",
  "/guardian",
  "/onboarding",
  "/ai",
];

export function portalByPath(pathname: string): PortalId | null {
  if (pathname.startsWith("/parent")) return "parent";
  if (pathname.startsWith("/teacher")) return "teacher";
  if (pathname.startsWith("/admin") || pathname.startsWith("/internal")) {
    return "admin";
  }
  if (SHARED_PAGES.includes(pathname)) return null;
  if (STUDENT_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return "student";
  }
  return null;
}

export function isPortalId(value: string | null): value is PortalId {
  return value === "student" || value === "parent" || value === "teacher" || value === "admin";
}

const ORDER: PortalId[] = ["student", "parent", "teacher", "admin"];

export function portalList(): PortalId[] {
  return ORDER;
}

export const ROLE_LABEL: Record<string, string> = {
  owner: "机构所有者",
  admin: "机构管理员",
  teacher: "教师",
  assistant: "助教",
  student: "学生",
  guardian: "家长",
  content_editor: "内容编辑",
};

const TEACHER_ROLES = ["owner", "admin", "teacher", "assistant"];
const ADMIN_ROLES = ["owner", "admin", "content_editor"];

export function canEnterTeacher(role: string, orgType?: string): boolean {
  if (!TEACHER_ROLES.includes(role)) return false;
  // 个人空间也可以进入教师端：独立教师先使用工作台，再按需创建机构工作区。
  return ["school", "training", "personal"].includes(orgType ?? "");
}

export function canEnterAdmin(role: string, orgType?: string): boolean {
  return (
    ADMIN_ROLES.includes(role) &&
    ["school", "training", "internal"].includes(orgType ?? "")
  );
}
