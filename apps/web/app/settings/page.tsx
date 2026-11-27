"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { ROLE_LABEL } from "@/lib/portals";

type Workspace = {
  id: string;
  name: string;
  type: string;
  role: string;
  slug: string | null;
};

type Me = {
  user: { id: string; name: string | null; email: string | null; phone: string | null };
  activeOrgId: string;
  role: string;
  workspaces: Workspace[];
};

type Entitlement = {
  feature: string;
  target: string;
  quota: number | null;
  used: number;
  remaining: number | null;
};

type ParentStudent = { studentUserId: string };

const FEATURE_LABEL: Record<string, string> = {
  diagnosis: "诊断",
  practice: "练习",
  ai: "AI 解释",
  ai_tutor: "AI 学习空间",
};

export default function SettingsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlement[]>([]);
  const [hasGuardian, setHasGuardian] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [meData, entitlementData, parentData] = await Promise.all([
        api<Me>("/api/me"),
        api<{ entitlements: Entitlement[] }>("/api/entitlements"),
        api<{ students: ParentStudent[] }>("/api/parent/students").catch(() => ({
          students: [],
        })),
      ]);
      setMe(meData);
      setEntitlements(entitlementData.entitlements);
      setHasGuardian(parentData.students.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载账号设置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState label="正在加载账号信息…" lines={4} />;
  if (error && !me) return <ErrorState message={error} onRetry={load} />;
  if (!me) return null;

  const activeWorkspace = me.workspaces.find((item) => item.id === me.activeOrgId);

  return (
    <div>
      <PageHeader
        eyebrow="账号与设置"
        title="账号信息"
        lede="查看当前账号、工作区与权益。资料编辑与通知偏好暂未开放，避免引入未完成的后端能力。"
      />

      {error && <ErrorState message={error} onRetry={load} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">账号</h2>
          <span className="tag">{ROLE_LABEL[me.role] ?? me.role}</span>
        </div>
        <ul className="version-list">
          <li className="version-item">
            <div className="version-head">
              <strong>姓名</strong>
              <span className="candidate-meta">{me.user.name ?? "未设置"}</span>
            </div>
          </li>
          <li className="version-item">
            <div className="version-head">
              <strong>邮箱</strong>
              <span className="candidate-meta">{me.user.email ?? "未绑定"}</span>
            </div>
          </li>
          <li className="version-item">
            <div className="version-head">
              <strong>手机号</strong>
              <span className="candidate-meta">{me.user.phone ?? "未绑定"}</span>
            </div>
          </li>
        </ul>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">工作区</h2>
          <span className="sheet-note">{me.workspaces.length} 个</span>
        </div>
        <ul className="version-list">
          {me.workspaces.map((workspace) => (
            <li className="version-item" key={workspace.id}>
              <div className="version-head">
                <strong>{workspace.name}</strong>
                <span className="candidate-meta">
                  {workspace.type} · {ROLE_LABEL[workspace.role] ?? workspace.role}
                  {workspace.id === me.activeOrgId ? " · 当前工作区" : ""}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <p className="hint">
          切换工作区请使用页面右上角的工作区选择器；不同工作区之间的数据按 org_id 隔离。
        </p>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">权益摘要</h2>
          <span className="sheet-note">{entitlements.length} 项</span>
        </div>
        {entitlements.length === 0 ? (
          <p className="hint">当前没有额外权益配置。</p>
        ) : (
          <ul className="version-list">
            {entitlements.map((item, index) => (
              <li className="version-item" key={`${item.feature}-${item.target}-${index}`}>
                <div className="version-head">
                  <strong>{FEATURE_LABEL[item.feature] ?? item.feature}</strong>
                  <span className="candidate-meta">
                    {item.target === "org" ? "机构" : "个人"} · 已用 {item.used} · 剩余{" "}
                    {item.remaining ?? "不限"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">隐私与授权</h2>
        </div>
        <div className="content-actions">
          <Link className="btn" href="/settings/privacy">
            查看授权与数据
          </Link>
          {activeWorkspace?.type !== "personal" && (
            <Link className="btn btn-ghost" href="/notifications">
              站内通知
            </Link>
          )}
          {hasGuardian && (
            <Link className="btn btn-ghost" href="/parent">
              进入家长端
            </Link>
          )}
          <Link className="btn btn-ghost" href="/student">
            进入学习空间
          </Link>
        </div>
      </section>
    </div>
  );
}
