"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { Brand } from "./brand";
import { GradeOnboardingDialog } from "./grade-onboarding-dialog";
import { Icon, type IconName } from "./icons";
import type { PortalId } from "@/lib/portals";

type Workspace = {
  id: string;
  name: string;
  type: string;
  role: string;
  slug: string | null;
};

export type LearningShellUser = {
  user: {
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    gradeLevel: number | null;
  };
  activeOrgId: string;
  role: string;
  workspaces: Workspace[];
};

const GRADE_PROMPT_SKIP_KEY = "k12.gradePromptSkipped";

export type LearningPortal = "student" | "parent" | "teacher";

type NavItem = {
  href: string;
  label: string;
  icon: IconName;
};

type PortalChrome = {
  chip: string;
  chipIcon: IconName;
  subtitle: string;
  sectionTitle: string;
  roleLabel: string;
  primary: NavItem[];
  resources?: NavItem[];
  mobile: NavItem[];
};

const PORTAL_CHROME: Record<LearningPortal, PortalChrome> = {
  student: {
    chip: "学员端",
    chipIcon: "cap",
    subtitle: "学习空间",
    sectionTitle: "学习",
    roleLabel: "学员",
    primary: [
      { href: "/student", label: "今日", icon: "home" },
      { href: "/diagnosis", label: "诊断", icon: "target" },
      { href: "/practice", label: "练习", icon: "book" },
      { href: "/review", label: "复习", icon: "clock" },
      { href: "/progress", label: "报告", icon: "chart" },
    ],
    resources: [
      { href: "/textbook", label: "教材库", icon: "book" },
      { href: "/mistakes", label: "错题本", icon: "layers" },
      { href: "/assignments", label: "我的作业", icon: "clipboard" },
      { href: "/ai", label: "AI 学习空间", icon: "spark" },
    ],
    mobile: [
      { href: "/student", label: "今日", icon: "home" },
      { href: "/diagnosis", label: "诊断", icon: "target" },
      { href: "/practice", label: "练习", icon: "book" },
      { href: "/review", label: "复习", icon: "clock" },
      { href: "/progress", label: "学情", icon: "chart" },
    ],
  },
  parent: {
    chip: "家长端",
    chipIcon: "users",
    subtitle: "陪伴成长",
    sectionTitle: "孩子成长",
    roleLabel: "家长",
    primary: [
      { href: "/parent", label: "家长首页", icon: "home" },
      { href: "/parent/children", label: "孩子与授权", icon: "users" },
      { href: "/parent/reports", label: "学习报告", icon: "chart" },
    ],
    mobile: [
      { href: "/parent", label: "首页", icon: "home" },
      { href: "/parent/reports", label: "周报", icon: "chart" },
      { href: "/notifications", label: "提醒", icon: "bell" },
    ],
  },
  teacher: {
    chip: "教师端",
    chipIcon: "clipboard",
    subtitle: "教学空间",
    sectionTitle: "教学",
    roleLabel: "教师",
    primary: [
      { href: "/teacher", label: "工作台", icon: "home" },
      { href: "/teacher/classes", label: "班级", icon: "users" },
      { href: "/teacher/assignments", label: "作业", icon: "clipboard" },
      { href: "/teacher/prepare", label: "AI 备课", icon: "spark" },
      { href: "/appeals", label: "内容申诉", icon: "alert" },
    ],
    mobile: [
      { href: "/teacher", label: "工作台", icon: "home" },
      { href: "/teacher/classes", label: "班级", icon: "users" },
      { href: "/teacher/assignments", label: "作业", icon: "clipboard" },
      { href: "/teacher/prepare", label: "备课", icon: "spark" },
      { href: "/notifications", label: "通知", icon: "bell" },
    ],
  },
};

const PORTAL_LINKS: Record<LearningPortal, { label: string; href: string }> = {
  student: { label: "学员端", href: "/student" },
  parent: { label: "家长端", href: "/parent" },
  teacher: { label: "教师端", href: "/teacher" },
};

const PAGE_LABELS: Array<[string, string]> = [
  ["/student", "今日"],
  ["/diagnosis", "诊断"],
  ["/practice", "练习"],
  ["/review", "复习"],
  ["/progress", "学情"],
  ["/report", "报告"],
  ["/path", "学习路径"],
  ["/mistakes", "错题本"],
  ["/textbook", "教材库"],
  ["/learn", "微课"],
  ["/assignments", "我的作业"],
  ["/ai", "AI 学习空间"],
  ["/guardian", "家长授权"],
  ["/notifications", "站内通知"],
  ["/settings", "账号与设置"],
  ["/onboarding", "校准"],
  ["/parent", "家长首页"],
  ["/parent/children", "孩子与授权"],
  ["/parent/reports", "学习报告"],
  ["/parent/accept", "接受邀请"],
  ["/teacher", "教师工作台"],
  ["/teacher/classes", "班级"],
  ["/teacher/assignments", "作业"],
  ["/teacher/prepare", "AI 备课"],
  ["/appeals", "内容申诉"],
  ["/status", "系统状态"],
];

function initials(name: string | null | undefined): string {
  const value = name?.trim();
  if (!value) return "学";
  return value.slice(0, 1).toUpperCase();
}

function isActive(pathname: string, href: string): boolean {
  if (
    href === "/student" ||
    href === "/parent" ||
    href === "/teacher"
  ) {
    return pathname === href;
  }
  if (href === "/progress") {
    return pathname === "/progress" || pathname.startsWith("/progress/") ||
      pathname === "/report" || pathname.startsWith("/report/");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function pageLabel(pathname: string, fallback: string): string {
  let best = "";
  let label = fallback;
  for (const [prefix, value] of PAGE_LABELS) {
    if (
      (pathname === prefix || pathname.startsWith(`${prefix}/`)) &&
      prefix.length > best.length
    ) {
      best = prefix;
      label = value;
    }
  }
  return label;
}

function closeMenu(event: MouseEvent<HTMLElement>): void {
  const details = event.currentTarget.closest("details");
  if (details) details.removeAttribute("open");
}

export function LearningShell({
  portal,
  children,
  me,
  unread,
  available,
  adminAllowed,
  onLogout,
}: {
  portal: LearningPortal;
  children: ReactNode;
  me: LearningShellUser | null;
  unread: number;
  available: PortalId[];
  adminAllowed: boolean;
  onLogout: () => void | Promise<void>;
}) {
  const pathname = usePathname();
  const chrome = PORTAL_CHROME[portal];
  const [dateLabel, setDateLabel] = useState("");
  const [gradeLevel, setGradeLevel] = useState<number | null>(
    me?.user.gradeLevel ?? null,
  );
  const [gradePromptSkipped, setGradePromptSkipped] = useState(false);
  const [gradePromptChecked, setGradePromptChecked] = useState(false);
  const label = pageLabel(pathname, chrome.primary[0]?.label ?? "工作台");
  const allNav = [...chrome.primary, ...(chrome.resources ?? [])];
  const activeItem =
    allNav.find((item) => isActive(pathname, item.href)) ?? chrome.primary[0];
  const activeWorkspace = me?.workspaces.find(
    (workspace) => workspace.id === me.activeOrgId,
  );
  const switchable = available.filter(
    (item): item is LearningPortal =>
      item !== "admin" &&
      item !== portal &&
      (item === "student" || item === "parent" || item === "teacher"),
  );

  useEffect(() => {
    setDateLabel(
      new Date().toLocaleDateString("zh-CN", {
        month: "long",
        day: "numeric",
        weekday: "long",
      }),
    );
  }, []);

  useEffect(() => {
    setGradeLevel(me?.user.gradeLevel ?? null);
  }, [me?.user.gradeLevel]);

  useEffect(() => {
    if (!me?.user.id) return;
    try {
      setGradePromptSkipped(
        window.sessionStorage.getItem(
          `${GRADE_PROMPT_SKIP_KEY}:${me.user.id}`,
        ) === "1",
      );
    } catch {
      // 隐私模式下无法读取会话存储时，仍允许弹窗出现。
    } finally {
      setGradePromptChecked(true);
    }
  }, [me?.user.id]);

  const showGradeDialog =
    portal === "student" &&
    me !== null &&
    gradePromptChecked &&
    gradeLevel === null &&
    !gradePromptSkipped &&
    (me.role === "student" || activeWorkspace?.type === "personal");

  function completeGradePrompt(level: number) {
    setGradeLevel(level);
    setGradePromptSkipped(false);
    try {
      if (me?.user.id) {
        window.sessionStorage.removeItem(`${GRADE_PROMPT_SKIP_KEY}:${me.user.id}`);
      }
    } catch {
      // 忽略隐私模式下的存储异常。
    }
    // 首次选择年级后整页刷新，确保首页年级标签与按年级加载的内容同时生效。
    window.location.reload();
  }

  function skipGradePrompt() {
    setGradePromptSkipped(true);
    try {
      if (me?.user.id) {
        window.sessionStorage.setItem(`${GRADE_PROMPT_SKIP_KEY}:${me.user.id}`, "1");
      }
    } catch {
      // 忽略隐私模式下的存储异常。
    }
  }

  function renderNavItem(item: NavItem) {
    const active = isActive(pathname, item.href);
    return (
      <Link
        className={`side-link${active ? " is-active" : ""}`}
        href={item.href}
        key={item.href}
        aria-current={active ? "page" : undefined}
      >
        <Icon name={item.icon} size={17} />
        <span>{item.label}</span>
      </Link>
    );
  }

  return (
    <div className="app-shell student-shell" data-portal={portal}>
      <a className="skip-link" href="#main">
        跳到正文
      </a>

      <aside className="sidebar student-rail">
        <Brand subtitle={chrome.subtitle} href={PORTAL_LINKS[portal].href} />

        <span className="portal-chip">
          <Icon name={chrome.chipIcon} size={13} />
          {chrome.chip}
        </span>

        <nav className="side-nav" aria-label={`${chrome.chip}导航`}>
          <div className="nav-section">
            <span className="nav-section-title">{chrome.sectionTitle}</span>
            {chrome.primary.map(renderNavItem)}
          </div>

          {chrome.resources && chrome.resources.length > 0 && (
            <details className="student-more">
              <summary>更多资源</summary>
              <div className="student-more-list">
                {chrome.resources.map(renderNavItem)}
              </div>
            </details>
          )}
        </nav>

        <div className="side-foot">
          <Link className="side-link" href="/notifications">
            <Icon name="bell" size={17} />
            <span>站内通知</span>
            {unread > 0 && <span className="side-count">{unread}</span>}
          </Link>
          <Link className="side-link" href="/settings">
            <Icon name="settings" size={17} />
            <span>账号与设置</span>
          </Link>

          {switchable.length > 0 && (
            <div className="side-portals" aria-label="切换学习工作台">
              {switchable.map((item) => (
                <Link
                  className="side-portal-link"
                  href={PORTAL_LINKS[item].href}
                  key={item}
                >
                  {PORTAL_LINKS[item].label}
                </Link>
              ))}
            </div>
          )}

          {adminAllowed && (
            <Link className="side-admin-link" href="/admin">
              <Icon name="shield" size={15} />
              机构后台
            </Link>
          )}

          <p className="side-note">
            数据按工作区隔离
            <br />
            {activeWorkspace?.name ?? "个人空间"}
          </p>
          <button className="side-logout" onClick={() => void onLogout()} type="button">
            <Icon name="logout" size={16} />
            退出登录
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar student-top">
          <div className="topbar-brand">
            <Brand compact subtitle={chrome.subtitle} href={PORTAL_LINKS[portal].href} />
          </div>
          <span className="student-mobile-label">{label}</span>

          <div className="topbar-context">
            <span className="topbar-title">
              <Icon name={activeItem?.icon ?? "home"} size={16} />
              {label}
            </span>
            <span className="topbar-sub">{dateLabel || chrome.subtitle}</span>
          </div>

          <div className="topbar-actions">
            <Link className="icon-btn" href="/notifications" aria-label="站内通知">
              <Icon name="bell" size={18} />
              {unread > 0 && <span className="icon-dot" aria-hidden="true" />}
            </Link>
            <Link className="user-chip" href="/settings" aria-label="账号与设置">
              <span className="avatar" aria-hidden="true">
                {initials(me?.user.name)}
              </span>
              <span className="user-meta">
                <span className="user-name">{me?.user.name ?? "同学"}</span>
                <span className="user-role">{chrome.roleLabel}</span>
              </span>
            </Link>

            <details className="student-menu">
              <summary className="icon-btn student-menu-trigger" aria-label="更多操作">
                <Icon name="menu" size={18} />
              </summary>
              <div className="student-menu-panel">
                {chrome.resources && chrome.resources.length > 0 && (
                  <div className="student-menu-section">
                    <span className="nav-section-title">资源</span>
                    {chrome.resources.map((item) => (
                      <Link
                        className="side-link"
                        href={item.href}
                        key={item.href}
                        onClick={closeMenu}
                      >
                        <Icon name={item.icon} size={16} />
                        <span>{item.label}</span>
                      </Link>
                    ))}
                  </div>
                )}

                {(switchable.length > 0 || adminAllowed) && (
                  <div className="student-menu-section">
                    <span className="nav-section-title">切换</span>
                    {switchable.map((item) => (
                      <Link
                        className="side-link"
                        href={PORTAL_LINKS[item].href}
                        key={item}
                        onClick={closeMenu}
                      >
                        <Icon
                          name={
                            item === "student"
                              ? "cap"
                              : item === "parent"
                                ? "users"
                                : "clipboard"
                          }
                          size={16}
                        />
                        <span>{PORTAL_LINKS[item].label}</span>
                      </Link>
                    ))}
                    {adminAllowed && (
                      <Link
                        className="side-admin-link"
                        href="/admin"
                        onClick={closeMenu}
                      >
                        <Icon name="shield" size={15} />
                        机构后台
                      </Link>
                    )}
                  </div>
                )}

                <div className="student-menu-section">
                  <span className="nav-section-title">账号</span>
                  <Link
                    className="side-link"
                    href="/notifications"
                    onClick={closeMenu}
                  >
                    <Icon name="bell" size={16} />
                    <span>站内通知</span>
                    {unread > 0 && <span className="side-count">{unread}</span>}
                  </Link>
                  <Link
                    className="side-link"
                    href="/settings"
                    onClick={closeMenu}
                  >
                    <Icon name="settings" size={16} />
                    <span>账号与设置</span>
                  </Link>
                  <button
                    className="side-logout"
                    onClick={() => {
                      void onLogout();
                    }}
                    type="button"
                  >
                    <Icon name="logout" size={16} />
                    退出登录
                  </button>
                </div>
              </div>
            </details>
          </div>
        </header>

        <main className="page" id="main">
          {children}
        </main>
      </div>

      <nav
        className={`bottom-nav${chrome.mobile.length === 3 ? " has-3" : ""}`}
        aria-label={`${chrome.chip}底部导航`}
      >
        {chrome.mobile.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              className={`bottom-link${active ? " is-active" : ""}`}
              href={item.href}
              key={item.href}
              aria-current={active ? "page" : undefined}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <GradeOnboardingDialog
        open={showGradeDialog}
        onSaved={completeGradePrompt}
        onSkip={skipGradePrompt}
      />
    </div>
  );
}
