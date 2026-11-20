"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { Brand } from "./brand";
import { Icon, type IconName } from "./icons";

const NAV: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/", label: "首页", icon: "home" },
  { href: "/path", label: "学习路径", icon: "route" },
  { href: "/api/deeptutor/sso", label: "AI 学习空间", icon: "book" },
  { href: "/assignments", label: "我的作业", icon: "book" },
  { href: "/teacher", label: "教师台", icon: "user" },
  { href: "/admin", label: "机构后台", icon: "report" },
  { href: "/report", label: "每周报告", icon: "report" },
  { href: "/guardian", label: "家长授权", icon: "user" },
  { href: "/parent/reports", label: "家长周报", icon: "book" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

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
