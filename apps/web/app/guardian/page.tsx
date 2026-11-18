"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Invitation = {
  id: string;
  email: string | null;
  status: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
};

type GuardianLink = {
  id: string;
  status: string;
  relation: string;
  createdAt: string;
  guardianName: string | null;
  guardianEmail: string | null;
  guardianPhone: string | null;
  consentVersion: string | null;
  consentGrantedAt: string | null;
  consentRevokedAt: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  active: "已授权",
  pending: "待接受",
  revoked: "已撤回",
  accepted: "已接受",
  expired: "已过期",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function GuardianPage() {
  const [links, setLinks] = useState<GuardianLink[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [email, setEmail] = useState("");
  const [acceptPath, setAcceptPath] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [linkData, inviteData] = await Promise.all([
      api<{ links: GuardianLink[] }>("/api/guardian/links"),
      api<{ invitations: Invitation[] }>("/api/guardian/invitations").catch(
        () => ({ invitations: [] as Invitation[] }),
      ),
    ]);
    setLinks(linkData.links);
    setInvitations(inviteData.invitations);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    let active = true;
    load()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载授权信息失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

  async function invite() {
    if (!email.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    setCopied(false);
    try {
      const data = await api<{
        invitation: Invitation;
        acceptToken: string;
        acceptPath: string;
      }>("/api/guardian/invitations", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setEmail("");
      setAcceptPath(data.acceptPath);
      setStatus("邀请已创建。把下面的链接发给家长，家长用自己的邮箱登录后打开即可。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建邀请失败");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(linkId: string) {
    if (busy) return;
    if (!window.confirm("撤回后家长将立即无法查看该学生的周报，确定撤回？")) {
      return;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/guardian/links/${linkId}/revoke`, { method: "POST" });
      setStatus("已撤回授权，家长访问立即失效。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "撤回失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!acceptPath) return;
    const url = `${origin}${acceptPath}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("复制失败，请手动选择链接复制。");
    }
  }

  return (
    <div>
      <PageHeader
        title="家长授权"
        lede="邀请家长查看学习周报。家长必须用自己的账号登录并明确同意；撤回授权后立即失效。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/parent/reports">
          查看家长周报
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}
      {acceptPath && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">邀请链接</h2>
            <span className="sheet-note">7 天内有效</span>
          </div>
          <p className="hint">
            {origin}
            {acceptPath}
          </p>
          <div className="content-actions">
            <button className="btn btn-sm" type="button" onClick={copyLink}>
              {copied ? "已复制" : "复制链接"}
            </button>
          </div>
        </section>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">邀请家长</h2>
          <span className="sheet-note">需要家长本人账号确认</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">家长邮箱</span>
            <input
              className="input"
              type="email"
              value={email}
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="parent@example.com"
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={invite}
              disabled={busy || !email.trim()}
            >
              创建邀请
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <LoadingState label="正在加载授权关系…" lines={3} />
      ) : (
        <>
          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">已授权的家长</h2>
              <span className="sheet-note">{links.length} 条</span>
            </div>
            {links.length === 0 ? (
              <EmptyState
                as="h3"
                title="还没有家长授权"
                description="创建邀请后，家长确认同意才会出现在这里。"
              />
            ) : (
              <ul className="version-list">
                {links.map((link) => (
                  <li className="version-item" key={link.id}>
                    <div className="version-head">
                      <strong>
                        {link.guardianName ?? link.guardianEmail ?? "家长账号"}
                      </strong>
                      <span
                        className={`tag${link.status === "active" ? " tag-green" : ""}`}
                      >
                        {STATUS_LABEL[link.status] ?? link.status}
                      </span>
                    </div>
                    <p className="candidate-meta">
                      {link.guardianEmail ?? link.guardianPhone ?? "—"} · 同意版本{" "}
                      {link.consentVersion ?? "—"} · 授权于{" "}
                      {formatDate(link.consentGrantedAt)}
                      {link.consentRevokedAt
                        ? ` · 撤回于 ${formatDate(link.consentRevokedAt)}`
                        : ""}
                    </p>
                    {link.status === "active" && (
                      <div className="content-actions">
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => revoke(link.id)}
                          disabled={busy}
                        >
                          撤回授权
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">待接受的邀请</h2>
              <span className="sheet-note">{invitations.length} 条</span>
            </div>
            {invitations.length === 0 ? (
              <p className="hint">没有待接受的邀请。</p>
            ) : (
              <ul className="version-list">
                {invitations.map((invitation) => (
                  <li className="version-item" key={invitation.id}>
                    <div className="version-head">
                      <strong>{invitation.email ?? "—"}</strong>
                      <span className="tag">
                        {STATUS_LABEL[invitation.status] ?? invitation.status}
                      </span>
                    </div>
                    <p className="candidate-meta">
                      创建于 {formatDate(invitation.createdAt)} · 过期于{" "}
                      {formatDate(invitation.expiresAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
