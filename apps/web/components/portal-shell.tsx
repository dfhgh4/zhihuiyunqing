"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { Brand } from "./brand";
import { Icon } from "./icons";
import { LearningShell } from "./student-shell";
import {
  PORTALS,
  ROLE_LABEL,
  canEnterAdmin,
  canEnterContent,
  canEnterTeacher,
  filterPortalSections,
  isPortalId,
  portalByPath,
  resolveMobileNav,
  type PortalId,
  type PortalNavItem,
} from "@/lib/portals";

type Workspace = {
  id: string;
  name: string;
  type: string;
  role: string;
  slug: string | null;
};

type MePayload = {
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

const BARE_PREFIXES = ["/login", "/student-login", "/parent/accept", "/403"];
const LAST_PORTAL_KEY = "k12.portal";

function isBarePath(pathname: string): boolean {
  return pathname === "/" || BARE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function initials(name: string | null | undefined): string {
  const value = name?.trim();
  if (!value) return "学";
  return value.slice(0, 1).toUpperCase();
}

export function PortalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const explicitPortal = portalByPath(pathname);
  const bare = isBarePath(pathname);

  const [portal, setPortal] = useState<PortalId>(explicitPortal ?? "student");
  const [me, setMe] = useState<MePayload | null>(null);
  const [unread, setUnread] = useState(0);
  const [aiRemaining, setAiRemaining] = useState<number | null | undefined>(
    undefined,
  );
  const [hasGuardian, setHasGuardian] = useState(false);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (explicitPortal) {
      setPortal(explicitPortal);
      try {
        window.sessionStorage.setItem(LAST_PORTAL_KEY, explicitPortal);
      } catch {
        // 忽略隐私模式下的存储异常。
      }
      return;
    }
    if (bare) return;
    try {
      const saved = window.sessionStorage.getItem(LAST_PORTAL_KEY);
      if (isPortalId(saved)) setPortal(saved);
    } catch {
      // 忽略隐私模式下的读取异常。
    }
  }, [explicitPortal, bare]);

  const loadMe = useCallback(async (): Promise<MePayload | null> => {
    const response = await fetch("/api/me");
    if (response.status === 401) {
      window.location.assign("/login");
      return null;
    }
    if (!response.ok) return null;
    const data = (await response.json()) as MePayload;
    setMe(data);
    return data;
  }, []);

  useEffect(() => {
    if (bare) return;
    void loadMe()
      .then((data) => {
        if (!data || explicitPortal) return;
        try {
          if (window.sessionStorage.getItem(LAST_PORTAL_KEY)) return;
        } catch {
          return;
        }
        const workspace = data.workspaces.find(
          (item) => item.id === data.activeOrgId,
        );
        if (canEnterAdmin(data.role, workspace?.type)) {
          setPortal("admin");
        } else if (canEnterTeacher(data.role, workspace?.type)) {
          setPortal("teacher");
        }
      })
      .catch(() => {});
    fetch("/api/parent/students")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { students?: unknown[] } | null) => {
        setHasGuardian(Boolean(data?.students && data.students.length > 0));
      })
      .catch(() => {});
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
          const rows = data?.entitlements ?? [];
          const row =
            rows.find(
              (item) => item.feature === "ai_tutor" && item.target === "user",
            ) ?? rows.find((item) => item.feature === "ai_tutor");
          setAiRemaining(row ? row.remaining : null);
        },
      )
      .catch(() => {});
  }, [bare, explicitPortal, loadMe]);

  useEffect(() => {
    if (bare) return;
    let active = true;
    fetch("/api/notifications?unread=1&limit=1")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { unread?: number } | null) => {
        if (!active || typeof data?.unread !== "number") return;
        setUnread(data.unread);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bare, pathname]);

  const meta = PORTALS[portal];
  const activeWorkspace = useMemo(
    () => me?.workspaces.find((item) => item.id === me.activeOrgId),
    [me],
  );
  const navContext = useMemo(
    () =>
      me
        ? {
            role: me.role,
            orgType: activeWorkspace?.type ?? null,
            hasGuardian,
          }
        : null,
    [me, activeWorkspace, hasGuardian],
  );
  const navSections = useMemo(
    () => filterPortalSections(portal, navContext),
    [portal, navContext],
  );
  const bottomNav = useMemo(
    () => resolveMobileNav(portal, navContext),
    [portal, navContext],
  );

  const teacherAllowed = me
    ? canEnterTeacher(me.role, activeWorkspace?.type)
    : false;
  const adminAllowed = me
    ? pathname.startsWith("/internal")
      ? canEnterContent(me.role)
      : canEnterAdmin(me.role, activeWorkspace?.type)
    : false;
  const denied =
    me !== null &&
    ((portal === "teacher" && !teacherAllowed) ||
      (portal === "admin" && !adminAllowed));

  const available = useMemo<PortalId[]>(() => {
    const list: PortalId[] = ["student"];
    if (hasGuardian) list.push("parent");
    if (teacherAllowed) list.push("teacher");
    return list;
  }, [hasGuardian, teacherAllowed]);

  const isActive = useCallback(
    (href: string) => {
      if (href === meta.home) return pathname === href;
      return pathname === href || pathname.startsWith(`${href}/`);
    },
    [pathname, meta.home],
  );

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  async function switchWorkspace(orgId: string) {
    if (!orgId || orgId === me?.activeOrgId) return;
    setSwitching(true);
    try {
      await fetch("/api/workspaces/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId }),
      });
      await loadMe();
      router.refresh();
    } finally {
      setSwitching(false);
    }
  }

  function renderNavItem(item: PortalNavItem) {
    const active = isActive(item.href);
    const content = (
      <>
        <Icon name={item.icon} size={18} />
        <span>{item.label}</span>
        {item.badge === "notifications" && unread > 0 && (
          <span className="side-count">{unread}</span>
        )}
        {item.badge === "ai" && aiRemaining !== undefined && (
          <span className="side-count is-muted">
            {aiRemaining === null ? "不限" : `剩余 ${aiRemaining}`}
          </span>
        )}
      </>
    );

    if (item.external) {
      return (
        <a className="side-link" href={item.href} key={item.href}>
          {content}
        </a>
      );
    }

    return (
      <Link
        className={`side-link${active ? " is-active" : ""}`}
        href={item.href}
        key={item.href}
        aria-current={active ? "page" : undefined}
      >
        {content}
      </Link>
    );
  }

  if (bare) {
    return <>{children}</>;
  }

  if (
    !denied &&
    (portal === "student" || portal === "parent" || portal === "teacher")
  ) {
    return (
      <LearningShell
        portal={portal}
        me={me}
        unread={unread}
        available={available}
        adminAllowed={adminAllowed}
        onLogout={logout}
      >
        {children}
      </LearningShell>
    );
  }

  const roleLabel = me
    ? activeWorkspace?.type === "personal"
      ? "个人学习者"
      : ROLE_LABEL[me.role] ?? me.role
    : "正在识别身份";

  return (
    <div className="app-shell" data-portal={portal}>
      <a className="skip-link" href="#main">
        跳到正文
      </a>

      <aside className="sidebar">
        <Brand subtitle={meta.tagline} href={meta.home} />

        <span className="portal-chip">
          <Icon name={meta.icon} size={13} />
          {meta.name}
        </span>

        <nav className="side-nav" aria-label={`${meta.name}导航`}>
          {navSections.map((section) => (
            <div className="nav-section" key={section.title}>
              <span className="nav-section-title">{section.title}</span>
              {section.items.map(renderNavItem)}
            </div>
          ))}
        </nav>

        <div className="side-foot">
          {available.length > 1 && (
            <div className="side-portals" aria-label="切换学习工作台">
              {available.map((item) => (
                <Link
                  className={`side-portal-link${item === portal ? " is-active" : ""}`}
                  href={PORTALS[item].home}
                  key={item}
                >
                  {PORTALS[item].name}
                </Link>
              ))}
            </div>
          )}
          {portal === "admin" ? (
            <Link className="side-admin-link" href="/student">
              <Icon name="arrow-left" size={15} />
              返回学习空间
            </Link>
          ) : adminAllowed ? (
            <Link className="side-admin-link" href="/admin">
              <Icon name="shield" size={15} />
              机构后台
            </Link>
          ) : null}
          <p className="side-note">
            数据按工作区隔离
            <br />
            {activeWorkspace?.name ?? "个人空间"}
          </p>
          <button className="side-logout" onClick={logout} type="button">
            <Icon name="logout" size={16} />
            退出登录
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-brand">
            <Brand compact subtitle={meta.name} href={meta.home} />
          </div>

          <div className="topbar-context">
            <span className="topbar-title">
              <Icon name={meta.icon} size={16} />
              {meta.name}
            </span>
            <span className="topbar-sub">{meta.description}</span>
          </div>

          <div className="topbar-actions">
            {me && me.workspaces.length > 1 && (
              <select
                className="workspace-select"
                aria-label="切换工作区"
                value={me.activeOrgId}
                disabled={switching}
                onChange={(event) => void switchWorkspace(event.target.value)}
              >
                {me.workspaces.map((workspace) => (
                  <option value={workspace.id} key={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            )}

            <Link className="icon-btn" href="/settings" aria-label="账号与设置">
              <Icon name="settings" size={18} />
            </Link>

            <Link className="icon-btn" href="/notifications" aria-label="站内通知">
              <Icon name="bell" size={18} />
              {unread > 0 && <span className="icon-dot" aria-hidden="true" />}
            </Link>

            {me && (
              <div className="user-chip">
                <span className="avatar" aria-hidden="true">
                  {initials(me.user.name)}
                </span>
                <span className="user-meta">
                  <span className="user-name">{me.user.name ?? "未命名"}</span>
                  <span className="user-role">{roleLabel}</span>
                </span>
              </div>
            )}

            <button
              className="icon-btn"
              onClick={logout}
              type="button"
              aria-label="退出登录"
            >
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>

        <main className="page" id="main">
          {denied && me ? (
            <div className="portal-denied">
              <span className="portal-denied-icon">
                <Icon name="shield" size={26} />
              </span>
              <h1>当前工作台需要机构身份</h1>
              <p>
                你正在访问{meta.name}，但当前工作区「
                {activeWorkspace?.name ?? "个人空间"}」不是可用的机构空间。
                请切换到机构工作区，或回到学员端继续学习。
              </p>
              <div className="portal-denied-actions">
                <Link className="btn" href="/student">
                  回到学员端
                </Link>
                {hasGuardian && (
                  <Link className="btn btn-ghost" href="/parent">
                    进入家长端
                  </Link>
                )}
              </div>
              {me.workspaces.length > 0 && (
                <label className="field" style={{ marginTop: 20, textAlign: "left" }}>
                  <span className="label">切换到机构工作区</span>
                  <select
                    className="input"
                    value={me.activeOrgId}
                    disabled={switching}
                    onChange={(event) => void switchWorkspace(event.target.value)}
                  >
                    {me.workspaces.map((workspace) => (
                      <option value={workspace.id} key={workspace.id}>
                        {workspace.name}（{workspace.type}）
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      <nav className="bottom-nav" aria-label={`${meta.name}底部导航`}>
        {bottomNav.map((item) => {
          const active = isActive(item.href);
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
    </div>
  );
}
