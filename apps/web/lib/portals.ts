import type { IconName } from "@/components/icons";

export type PortalId = "student" | "parent" | "teacher" | "admin";

export type PortalNavItem = {
  href: string;
  label: string;
  icon: IconName;
  /** 站外或 API 跳转，使用原生 a 标签。 */
  external?: boolean;
  /** 需要显示未读数的入口。 */
  badge?: "notifications" | "ai";
};

export type PortalNavSection = {
  title: string;
  items: PortalNavItem[];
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
            href: "/api/deeptutor/sso",
            label: "AI 学习空间",
            icon: "spark",
            external: true,
            badge: "ai",
          },
          { href: "/assignments", label: "我的作业", icon: "clipboard" },
        ],
      },
      {
        title: "成长",
        items: [
          { href: "/progress", label: "学情", icon: "trending-up" },
          { href: "/report", label: "每周报告", icon: "chart" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
          { href: "/guardian", label: "家长授权", icon: "users" },
        ],
      },
    ],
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
          { href: "/parent/reports", label: "学习报告", icon: "chart" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
        ],
      },
    ],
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
        ],
      },
    ],
  },
  admin: {
    id: "admin",
    name: "机构端",
    tagline: "机构运营",
    home: "/admin",
    icon: "shield",
    description: "权益、成员、生命周期与内容教研",
    highlights: ["租户隔离与权益用量透明", "学校生命周期支持 dry-run", "内容审核与发布留痕"],
    nav: [
      {
        title: "机构运营",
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
        items: [
          { href: "/internal/content", label: "内容库", icon: "book" },
          { href: "/internal/questions", label: "题目审核", icon: "clipboard" },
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
        items: [
          { href: "/appeals", label: "内容申诉", icon: "alert" },
          { href: "/admin/jobs", label: "任务中心", icon: "settings" },
          { href: "/status", label: "系统状态", icon: "settings" },
          {
            href: "/notifications",
            label: "站内通知",
            icon: "bell",
            badge: "notifications",
          },
        ],
      },
    ],
  },
};

/** 共享页面：沿用当前工作台外观，避免跳转后身份错乱。 */
const SHARED_PAGES = ["/notifications", "/appeals", "/status"];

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
  "/guardian",
  "/onboarding",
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
  return TEACHER_ROLES.includes(role) && ["school", "training"].includes(orgType ?? "");
}

export function canEnterAdmin(role: string, orgType?: string): boolean {
  return (
    ADMIN_ROLES.includes(role) &&
    ["school", "training", "internal"].includes(orgType ?? "")
  );
}
