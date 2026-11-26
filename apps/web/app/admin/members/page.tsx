"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  MEMBER_ROLE_LABEL,
  MEMBER_ROLES,
  memberStatusLabel,
  type MemberRole,
  type OrgMember,
  type OrgMemberOverview,
} from "@/lib/member-roles";

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function roleLabel(role: string): string {
  return MEMBER_ROLE_LABEL[role as MemberRole] ?? role;
}

/** 管理员只能授予普通成员角色；所有者可以授予管理员。 */
function assignableRoles(viewerRole: string): MemberRole[] {
  return viewerRole === "owner"
    ? [...MEMBER_ROLES]
    : MEMBER_ROLES.filter((role) => role !== "owner" && role !== "admin");
}

export default function AdminMembersPage() {
  const [data, setData] = useState<OrgMemberOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("student");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api<OrgMemberOverview>("/api/admin/members"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载成员列表失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addMember() {
    if (!email.trim()) return;
    setBusyId("add");
    setError(null);
    setStatus(null);
    try {
      const member = await api<OrgMember>("/api/admin/members", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), role }),
      });
      setEmail("");
      setStatus(`已添加 ${member.name || member.email || "成员"}（${roleLabel(member.role)}）`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加成员失败");
    } finally {
      setBusyId(null);
    }
  }

  async function patchMember(
    member: OrgMember,
    input: { role?: MemberRole; status?: "active" | "disabled" },
  ) {
    setBusyId(member.membershipId);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/admin/members/${member.membershipId}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      });
      const label = member.name || member.email || "成员";
      setStatus(
        input.role
          ? `已将 ${label} 调整为${roleLabel(input.role)}`
          : `已${input.status === "active" ? "启用" : "禁用"} ${label}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新成员失败");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingState label="正在加载成员列表…" lines={5} />;

  const roles = data ? assignableRoles(data.viewerRole) : [];
  const isOwner = data?.viewerRole === "owner";

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 成员管理"
        title="成员管理"
        lede="按邮箱把已注册用户加入机构，调整角色或启用/禁用成员；管理员与所有者角色仅由所有者调整。"
        actions={data ? <span className="tag">{data.stats.total} 名成员</span> : undefined}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/classes">
          班级管理
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/audit">
          审计日志
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {data && (
        <section className="metric-strip" aria-label="成员总览">
          <div className="metric">
            <div className="metric-value">{data.stats.total}</div>
            <div className="metric-label">成员总数</div>
          </div>
          <div className="metric">
            <div className="metric-value">{data.stats.owners}</div>
            <div className="metric-label">启用所有者</div>
          </div>
          <div className="metric">
            <div className="metric-value">{data.stats.teachers}</div>
            <div className="metric-label">教师</div>
          </div>
          <div className="metric">
            <div className="metric-value">{data.stats.students}</div>
            <div className="metric-label">学生</div>
          </div>
          <div className="metric">
            <div className="metric-value">{data.stats.disabled}</div>
            <div className="metric-label">已禁用</div>
          </div>
        </section>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="users" size={15} />
            </span>
            添加成员
          </h2>
          <span className="sheet-note">对方需先注册登录一次</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">邮箱</span>
            <input
              className="input"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="teacher@example.com"
            />
          </label>
          <label className="field">
            <span className="label">角色</span>
            <select
              className="input"
              value={role}
              onChange={(event) => setRole(event.target.value as MemberRole)}
            >
              {roles.map((item) => (
                <option value={item} key={item}>
                  {MEMBER_ROLE_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={addMember}
              disabled={busyId !== null || !email.trim()}
            >
              {busyId === "add" ? "添加中…" : "添加成员"}
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="clipboard" size={15} />
            </span>
            成员列表
          </h2>
          <span className="sheet-note">按加入时间排序</span>
        </div>
        {!data || data.members.length === 0 ? (
          <EmptyState
            as="h3"
            title="还没有成员"
            description="在上方输入已注册用户的邮箱，把第一位成员加入机构。"
          />
        ) : (
          <ul className="version-list">
            {data.members.map((member) => {
              const isSelf = member.userId === data.currentUserId;
              const protectedRole =
                member.role === "owner" || member.role === "admin";
              const canManage = !isSelf && (isOwner || !protectedRole);
              const busy = busyId === member.membershipId;
              return (
                <li className="version-item" key={member.membershipId}>
                  <div className="version-head">
                    <strong>{member.name || member.email || member.userId}</strong>
                    <span className="candidate-meta">
                      {roleLabel(member.role)} ·{" "}
                      {memberStatusLabel(member.status)} · 加入{" "}
                      {formatDate(member.joinedAt)}
                      {isSelf ? " · 当前账号" : ""}
                    </span>
                  </div>
                  <p className="candidate-meta">{member.email ?? "未绑定邮箱"}</p>
                  {isSelf ? (
                    <p className="hint">不能修改自己的角色或状态。</p>
                  ) : !canManage ? (
                    <p className="hint">管理员与所有者角色仅由机构所有者调整。</p>
                  ) : (
                    <div className="content-actions">
                      <label className="field">
                        <span className="label">角色</span>
                        <select
                          className="input"
                          value={member.role}
                          disabled={busy}
                          onChange={(event) =>
                            void patchMember(member, {
                              role: event.target.value as MemberRole,
                            })
                          }
                        >
                          {roles.map((item) => (
                            <option value={item} key={item}>
                              {MEMBER_ROLE_LABEL[item]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const next = member.status === "active" ? "disabled" : "active";
                          if (
                            next === "disabled" &&
                            !window.confirm(
                              `禁用「${member.name || member.email || "该成员"}」？禁用后无法登录当前机构。`,
                            )
                          ) {
                            return;
                          }
                          void patchMember(member, { status: next });
                        }}
                      >
                        {busy ? "处理中…" : member.status === "active" ? "禁用" : "启用"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
