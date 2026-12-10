"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { Brand } from "./brand";
import { Icon, type IconName } from "./icons";

const NAV: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/", label: "首页", icon: "home" },
  { href: "/diagnosis", label: "单元诊断", icon: "route" },
  { href: "/path", label: "学习路径", icon: "route" },
  { href: "/practice", label: "题库练习", icon: "book" },
  { href: "/review", label: "复习中心", icon: "route" },
  { href: "/textbook", label: "教材库", icon: "book" },
  { href: "/api/deeptutor/sso", label: "AI 学习空间", icon: "book" },
  { href: "/assignments", label: "我的作业", icon: "book" },
  { href: "/teacher", label: "教师台", icon: "user" },
  { href: "/admin", label: "机构后台", icon: "report" },
  { href: "/report", label: "每周报告", icon: "report" },
  { href: "/notifications", label: "站内通知", icon: "alert" },
  { href: "/guardian", label: "家长授权", icon: "user" },
  { href: "/parent/reports", label: "家长周报", icon: "book" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [aiRemaining, setAiRemaining] = useState<number | null | undefined>(undefined);
  const [notificationUnread, setNotificationUnread] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/notifications?unread=1&limit=1")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { unread?: number } | null) => {
        if (!active || typeof data?.unread !== "number") return;
        setNotificationUnread(data.unread);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname]);

  useEffect(() => {
    let active = true;
    fetch("/api/entitlements")
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (
          data: {
            entitlements?: Array<{
              feature: string;
              target: string;
              remaining: number | null;
            }>;
          } | null,
        ) => {
          if (!active || !data?.entitlements) return;
          const rows = data.entitlements;
          const row =
            rows.find((item) => item.feature === "ai_tutor" && item.target === "user") ??
            rows.find((item) => item.feature === "ai_tutor");
          setAiRemaining(row ? row.remaining : null);
        },
      )
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (pathname === "/login" || pathname === "/student-login") {
    return <>{children}</>;
  }

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        跳到正文
      </a>

      <aside className="sidebar">
        <Brand />

        <nav className="side-nav" aria-label="主导航">
          {NAV.map((item) =>
            item.href.startsWith("/api/") ? (
              <a className="side-link" href={item.href} key={item.href}>
                <Icon name={item.icon} size={18} />
                {item.label}
                {item.href === "/api/deeptutor/sso" && aiRemaining !== undefined && (
                  <span className="side-count">
                    {aiRemaining === null ? "不限" : `剩余 ${aiRemaining}`}
                  </span>
                )}
              </a>
            ) : (
              <Link
                className={`side-link${isActive(item.href) ? " is-active" : ""}`}
                href={item.href}
                key={item.href}
                aria-current={isActive(item.href) ? "page" : undefined}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
                {item.href === "/notifications" && notificationUnread > 0 && (
                  <span className="side-count">{notificationUnread}</span>
                )}
              </Link>
            ),
          )}
        </nav>

        <div className="side-foot">
          <p className="side-note">
            数据按工作区隔离
            <br />
            当前为个人自用版
          </p>
          <button className="side-logout" onClick={logout} type="button">
            <Icon name="logout" size={16} />
            退出登录
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="mobile-bar">
          <Brand compact />
          <button
            className="mobile-logout"
            onClick={logout}
            type="button"
            aria-label="退出登录"
          >
            <Icon name="logout" size={18} />
          </button>
        </header>

        <main className="page" id="main">
          {children}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="底部导航">
        {NAV.map((item) => (
          <Link
            className={`bottom-link${isActive(item.href) ? " is-active" : ""}`}
            href={item.href}
            key={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
