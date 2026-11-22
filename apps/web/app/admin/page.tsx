"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Entitlement = {
  id: string;
  feature: string;
  quota: number | null;
  used: number;
  remaining: number | null;
  quotaPeriod: string;
  periodStart: string;
  periodEnd: string;
  source: string;
};

type Usage = { feature: string; costMicros: number; entries: number };
type Me = { role: string; activeOrgId: string };
type Member = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  status: string;
};

const FEATURE_LABEL: Record<string, string> = {
  diagnosis: "诊断",
  practice: "练习",
  ai: "AI 解释",
  ai_tutor: "AI 学习空间",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  });
}

export default function AdminPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlement[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [feature, setFeature] = useState("diagnosis");
  const [quota, setQuota] = useState("100");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [meData, entitlementData, memberData] = await Promise.all([
      api<Me>("/api/me"),
      api<{ entitlements: Entitlement[]; usage: Usage[] }>("/api/admin/entitlements"),
      api<{ users: Member[]; currentUserId: string }>("/api/admin/users"),
    ]);
    setMe(meData);
    setEntitlements(entitlementData.entitlements);
    setUsage(entitlementData.usage);
    setMembers(memberData.users);
    setCurrentUserId(memberData.currentUserId);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载机构后台失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [load]);

  async function grant() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api("/api/admin/entitlements", {
        method: "POST",
        body: JSON.stringify({
          feature,
          quota: quota.trim() === "" ? null : Number(quota),
        }),
      });
      await load();
      setStatus("权益已保存（本月生效，可覆盖同来源配额）");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存权益失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: Member) {
    const label = member.name || member.email || member.id;
    if (!window.confirm(`删除成员「${label}」？将同时清理其 AI 学习空间数据。`)) {
      return;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/admin/users/${member.id}`, { method: "DELETE" });
      await load();
      setStatus(`已删除 ${label}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除成员失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingState label="正在加载机构后台…" lines={3} />;
  }

  return (
    <div>
      <PageHeader
        title="机构后台"
        lede="查看本机构权益与近 30 天用量；配额按月生效，诊断预占由数据库原子扣减。"
        actions={me ? <span className="tag">角色 {me.role}</span> : undefined}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          教师台
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/audit">
          审计日志
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/lifecycle">
          学校生命周期
        </Link>
        <a className="btn btn-ghost btn-sm" href="/api/admin/org-report?format=csv">
          导出机构报表
        </a>
        <Link className="btn btn-ghost btn-sm" href="/appeals">
          内容申诉
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/status">
          系统状态
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">权益</h2>
          <span className="sheet-note">{entitlements.length} 项</span>
        </div>
        {entitlements.length === 0 ? (
          <p className="hint">还没有权益配置。个人空间默认带 100 次诊断额度。</p>
        ) : (
          <ul className="version-list">
            {entitlements.map((item) => (
              <li className="version-item" key={item.id}>
                <div className="version-head">
                  <strong>{FEATURE_LABEL[item.feature] ?? item.feature}</strong>
                  <span className="candidate-meta">
                    {item.used}/{item.quota ?? "不限"} · {item.source} ·{" "}
                    {formatDate(item.periodStart)} – {formatDate(item.periodEnd)}
                  </span>
                </div>
                <p className="version-text">
                  剩余 {item.remaining ?? "不限"} · {item.quotaPeriod}
                </p>
              </li>
            ))}
          </ul>
        )}

        <h3 className="content-subtitle">发放/调整权益</h3>
        <div className="content-form">
          <label className="field">
            <span className="label">功能</span>
            <select
              className="input"
              value={feature}
              onChange={(event) => setFeature(event.target.value)}
            >
              <option value="diagnosis">诊断</option>
              <option value="practice">练习</option>
              <option value="ai">AI 解释</option>
              <option value="ai_tutor">AI 学习空间</option>
            </select>
          </label>
          <label className="field">
            <span className="label">本月配额（留空表示不限）</span>
            <input
              className="input"
              type="number"
              min={0}
              value={quota}
              onChange={(event) => setQuota(event.target.value)}
            />
          </label>
          <div className="content-actions">
            <button className="btn" type="button" onClick={grant} disabled={busy}>
              保存权益
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">近 30 天用量</h2>
          <span className="sheet-note">按功能汇总</span>
        </div>
        {usage.length === 0 ? (
          <p className="hint">暂无用量记录。</p>
        ) : (
          <ul className="version-list">
            {usage.map((item) => (
              <li className="version-item" key={item.feature}>
                <div className="version-head">
                  <strong>{FEATURE_LABEL[item.feature] ?? item.feature}</strong>
                  <span className="candidate-meta">
                    {item.entries} 次 · {(item.costMicros / 1_000_000).toFixed(4)} 元
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">成员</h2>
          <span className="sheet-note">{members.length} 人</span>
        </div>
        {members.length === 0 ? (
          <p className="hint">暂无成员。</p>
        ) : (
          <ul className="version-list">
            {members.map((member) => (
              <li className="version-item" key={member.id}>
                <div className="version-head">
                  <strong>{member.name || member.email || member.id}</strong>
                  <span className="candidate-meta">
                    {member.role} · {member.status}
                    {member.id === currentUserId ? " · 当前账号" : ""}
                  </span>
                </div>
                {member.id !== currentUserId && (
                  <div className="content-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => removeMember(member)}
                      disabled={busy}
                    >
                      删除
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="hint">
          有题目、内容或作业的成员需先转移或归档；删除会同步清理 DeepTutor 账号与学习空间。
        </p>
      </section>
    </div>
  );
}
