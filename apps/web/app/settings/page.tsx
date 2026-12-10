"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { DataRow } from "@/components/data-row";
import { Icon } from "@/components/icons";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { GRADE_OPTIONS, gradeLabel } from "@/lib/grades";
import { ROLE_LABEL } from "@/lib/portals";

type Workspace = {
  id: string;
  name: string;
  type: string;
  role: string;
  slug: string | null;
};

type NotificationPreferences = {
  assignmentReminder: boolean;
  weeklyReport: boolean;
  systemAnnouncement: boolean;
};

type PreferenceKey = keyof NotificationPreferences;

type Me = {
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
  notificationPreferences: NotificationPreferences;
};

type ProfileResponse = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  gradeLevel: number | null;
  notificationPreferences: NotificationPreferences;
};

type SelfDeletionBlockers = {
  questions: number;
  contentItems: number;
  contentVersions: number;
  contentReviews: number;
  assignments: number;
  soloOwnedOrgs: number;
};

const BLOCKER_ITEMS: Array<{ key: keyof SelfDeletionBlockers; label: string }> = [
  { key: "questions", label: "创建的题目" },
  { key: "contentItems", label: "创建的内容" },
  { key: "contentVersions", label: "内容版本" },
  { key: "contentReviews", label: "内容审核记录" },
  { key: "assignments", label: "创建的作业" },
  { key: "soloOwnedOrgs", label: "作为唯一所有者的机构" },
];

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

const PREFERENCE_ITEMS: Array<{
  key: PreferenceKey;
  label: string;
  description: string;
}> = [
  {
    key: "assignmentReminder",
    label: "作业发布提醒",
    description: "班级发布新作业时收到站内通知。",
  },
  {
    key: "weeklyReport",
    label: "周报生成提醒",
    description: "每周学习周报生成后收到站内通知。",
  },
  {
    key: "systemAnnouncement",
    label: "系统与运营通知",
    description: "内容审核、权益调整等系统消息。",
  },
];

export default function SettingsPage() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlement[]>([]);
  const [hasGuardian, setHasGuardian] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [gradeLevel, setGradeLevel] = useState<number | null>(null);
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    assignmentReminder: true,
    weeklyReport: true,
    systemAnnouncement: true,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const [emailEditing, setEmailEditing] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [emailDevCode, setEmailDevCode] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);

  const [blockers, setBlockers] = useState<SelfDeletionBlockers | null>(null);
  const [blockersLoading, setBlockersLoading] = useState(true);
  const [deleteStage, setDeleteStage] = useState<"idle" | "verify">("idle");
  const [deleteContact, setDeleteContact] = useState("");
  const [deleteCode, setDeleteCode] = useState("");
  const [deleteDevCode, setDeleteDevCode] = useState<string | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
      setName(meData.user.name ?? "");
      setPhone(meData.user.phone ?? "");
      setGradeLevel(meData.user.gradeLevel ?? null);
      setPreferences(meData.notificationPreferences);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载账号设置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    setBlockersLoading(true);
    api<{ blockers: SelfDeletionBlockers }>("/api/me/delete/blockers")
      .then((data) => {
        if (!cancelled) setBlockers(data.blockers);
      })
      .catch(() => {
        if (!cancelled) setBlockers(null);
      })
      .finally(() => {
        if (!cancelled) setBlockersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [me]);

  async function switchWorkspace(orgId: string) {
    if (!me || orgId === me.activeOrgId || switchingId) return;
    setSwitchingId(orgId);
    setError(null);
    try {
      await api("/api/workspaces/switch", {
        method: "POST",
        body: JSON.stringify({ orgId }),
      });
      router.refresh();
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换工作区失败");
      setSwitchingId(null);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSaved(null);
    try {
      const data = await api<ProfileResponse>("/api/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() === "" ? null : phone.trim(),
          gradeLevel,
          notificationPreferences: preferences,
        }),
      });
      setMe((current) =>
        current
          ? {
              ...current,
              user: {
                id: data.id,
                name: data.name,
                email: data.email,
                phone: data.phone,
                gradeLevel: data.gradeLevel,
              },
              notificationPreferences: data.notificationPreferences,
            }
          : current,
      );
      setName(data.name ?? "");
      setPhone(data.phone ?? "");
      setGradeLevel(data.gradeLevel ?? null);
      setPreferences(data.notificationPreferences);
      setSaved("个人资料与通知偏好已保存");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function sendEmailCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    try {
      const result = await api<{ devCode?: string }>(
        "/api/me/email/change/request",
        {
          method: "POST",
          body: JSON.stringify({ email: newEmail.trim() }),
        },
      );
      setEmailSent(true);
      setEmailDevCode(result.devCode ?? null);
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "发送验证码失败");
    } finally {
      setEmailBusy(false);
    }
  }

  async function confirmEmailChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    try {
      const result = await api<{ email: string; sessionsRevoked: number }>(
        "/api/me/email/change/verify",
        {
          method: "POST",
          body: JSON.stringify({
            email: newEmail.trim(),
            code: emailCode.trim(),
          }),
        },
      );
      setMe((current) =>
        current
          ? { ...current, user: { ...current.user, email: result.email } }
          : current,
      );
      setEmailEditing(false);
      setEmailSent(false);
      setEmailCode("");
      setEmailDevCode(null);
      setNewEmail("");
      setEmailNotice(
        result.sessionsRevoked > 0
          ? `邮箱已更新为 ${result.email}；其他 ${result.sessionsRevoked} 个设备已退出登录，请使用新邮箱重新登录。`
          : `邮箱已更新为 ${result.email}，下次登录请使用新邮箱接收验证码。`,
      );
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "修改邮箱失败");
    } finally {
      setEmailBusy(false);
    }
  }

  function cancelEmailChange() {
    setEmailEditing(false);
    setEmailSent(false);
    setEmailCode("");
    setEmailDevCode(null);
    setNewEmail("");
    setEmailError(null);
  }

  async function requestDeletion() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const result = await api<{
        contact: { channel: "email" | "phone"; masked: string };
        devCode?: string;
      }>("/api/me/delete/request", { method: "POST" });
      setDeleteContact(result.contact.masked);
      setDeleteDevCode(result.devCode ?? null);
      setDeleteStage("verify");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "发送注销验证码失败");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmDeletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api("/api/me/delete/verify", {
        method: "POST",
        body: JSON.stringify({ code: deleteCode.trim() }),
      });
      window.location.href = "/login";
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "注销账号失败");
      setDeleteBusy(false);
    }
  }

  function cancelDeletion() {
    setDeleteStage("idle");
    setDeleteContact("");
    setDeleteCode("");
    setDeleteDevCode(null);
    setDeleteConfirmed(false);
    setDeleteError(null);
  }

  if (loading) return <LoadingState label="正在加载账号信息…" lines={4} />;
  if (error && !me) return <ErrorState message={error} onRetry={load} />;
  if (!me) return null;

  const activeWorkspace = me.workspaces.find((item) => item.id === me.activeOrgId);
  const enabledPreferences = Object.values(preferences).filter(Boolean).length;

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">账号与设置</h1>
          <p className="study-lede">
            编辑个人资料、登录邮箱与通知偏好；工作区、权益与隐私入口在这里统一查看。
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{ROLE_LABEL[me.role] ?? me.role}</span>
          <span className="tag">{activeWorkspace?.name ?? "个人空间"}</span>
        </div>
      </header>

      <div className="study-toolbar">
        <Link className="study-link" href="/settings/privacy">
          隐私与授权
        </Link>
        <Link className="study-link" href="/student">
          返回学习首页
        </Link>
      </div>

      {error && <ErrorState message={error} onRetry={load} />}

      <div className="study-grid">
        <div className="today-main">
          <section className="panel study-panel" aria-label="个人资料">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="user" size={15} />
                </span>
                个人资料
              </h2>
              <span className="tag">仅本人可修改</span>
            </div>
            <form className="content-form" onSubmit={saveProfile}>
              <label className="field">
                <span className="label">姓名</span>
                <input
                  className="input"
                  value={name}
                  maxLength={50}
                  required
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">手机号（用于登录验证，可留空）</span>
                <input
                  className="input"
                  value={phone}
                  inputMode="tel"
                  placeholder="例如 13800000000"
                  onChange={(event) => setPhone(event.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">学习年级</span>
                <select
                  className="input"
                  value={gradeLevel ?? ""}
                  onChange={(event) =>
                    setGradeLevel(
                      event.target.value === "" ? null : Number(event.target.value),
                    )
                  }
                >
                  <option value="">未设置</option>
                  {GRADE_OPTIONS.map((option) => (
                    <option value={option.level} key={option.level}>
                      {option.stage} · {option.label}
                    </option>
                  ))}
                </select>
                <span className="hint">
                  用于默认匹配教材、题库与练习内容；修改后返回题库和教材库会按新年级显示。
                </span>
              </label>

              <div className="field">
                <span className="label">通知偏好</span>
                <div>
                  {PREFERENCE_ITEMS.map((item) => (
                    <label className="data-row" key={item.key}>
                      <span className="data-label">
                        <input
                          type="checkbox"
                          checked={preferences[item.key]}
                          disabled={saving}
                          onChange={(event) =>
                            setPreferences((current) => ({
                              ...current,
                              [item.key]: event.target.checked,
                            }))
                          }
                        />
                        <span style={{ marginLeft: 8 }}>{item.label}</span>
                      </span>
                      <span className="data-value">
                        <span className="hint">{item.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="hint">
                  关闭后仍可在“站内通知”中查看历史消息，但不再收到对应新通知。
                </p>
              </div>

              {saveError && (
                <p className="hint" role="alert">
                  {saveError}
                </p>
              )}
              {saved && (
                <p className="hint" role="status">
                  {saved}
                </p>
              )}

              <div className="content-actions">
                <button className="btn" type="submit" disabled={saving}>
                  {saving ? "保存中…" : "保存资料与偏好"}
                </button>
              </div>
            </form>
          </section>

          <section className="panel study-panel" aria-label="登录邮箱">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="message" size={15} />
                </span>
                登录邮箱
              </h2>
              <span className="tag">{me.user.email ? "已绑定" : "未绑定"}</span>
            </div>
            <DataRow label="当前邮箱" value={me.user.email ?? "未绑定"} />
            <p className="hint hint-spaced">
              修改邮箱需要先通过新邮箱验证；修改后，登录验证码将发送到新邮箱，其他设备会被退出登录。
            </p>
            {emailNotice && (
              <p className="hint" role="status">
                {emailNotice}
              </p>
            )}

            {!emailEditing ? (
              <div className="content-actions">
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    setEmailEditing(true);
                    setEmailError(null);
                    setEmailNotice(null);
                  }}
                >
                  修改邮箱
                </button>
              </div>
            ) : (
              <form
                className="content-form"
                onSubmit={emailSent ? confirmEmailChange : sendEmailCode}
              >
                <label className="field">
                  <span className="label">新邮箱</span>
                  <input
                    className="input"
                    type="email"
                    name="email"
                    autoComplete="email"
                    spellCheck={false}
                    value={newEmail}
                    placeholder="you@example.com"
                    required
                    disabled={emailSent || emailBusy}
                    onChange={(event) => setNewEmail(event.target.value)}
                  />
                </label>

                {emailSent && (
                  <label className="field">
                    <span className="label">验证码</span>
                    <input
                      className="input"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={emailCode}
                      placeholder="6 位验证码"
                      disabled={emailBusy}
                      onChange={(event) => setEmailCode(event.target.value)}
                    />
                  </label>
                )}

                {emailDevCode && (
                  <p className="dev-note">开发环境验证码：{emailDevCode}</p>
                )}
                {emailError && (
                  <p className="error" role="alert">
                    {emailError}
                  </p>
                )}

                <div className="content-actions">
                  <button
                    className="btn"
                    type="submit"
                    disabled={
                      emailBusy ||
                      !newEmail.trim() ||
                      (emailSent && emailCode.trim().length < 4)
                    }
                  >
                    {emailBusy ? "处理中…" : emailSent ? "确认修改" : "发送验证码"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={cancelEmailChange}
                    disabled={emailBusy}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="panel study-panel" aria-label="工作区">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="layers" size={15} />
                </span>
                工作区
              </h2>
              <span className="tag">{me.workspaces.length} 个</span>
            </div>
            <ul className="version-list">
              {me.workspaces.map((workspace) => (
                <li className="version-item" key={workspace.id}>
                  <div className="version-head">
                    <strong>{workspace.name}</strong>
                    {workspace.id === me.activeOrgId ? (
                      <span className="tag tag-green">当前</span>
                    ) : (
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        disabled={switchingId !== null}
                        onClick={() => void switchWorkspace(workspace.id)}
                      >
                        {switchingId === workspace.id ? "切换中…" : "切换"}
                      </button>
                    )}
                  </div>
                  <p className="candidate-meta">
                    {workspace.type} ·{" "}
                    {ROLE_LABEL[workspace.role] ?? workspace.role}
                    {workspace.id === me.activeOrgId ? " · 当前工作区" : ""}
                  </p>
                </li>
              ))}
            </ul>
            <p className="hint hint-spaced">
              不同工作区之间的数据按 org_id 隔离；切换后会重新加载当前工作区。
            </p>
          </section>

          <section className="panel study-panel" aria-label="权益摘要">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="award" size={15} />
                </span>
                权益摘要
              </h2>
              <span className="tag">{entitlements.length} 项</span>
            </div>
            {entitlements.length === 0 ? (
              <p className="hint">当前没有额外权益配置。</p>
            ) : (
              <ul className="version-list">
                {entitlements.map((item, index) => (
                  <li
                    className="version-item"
                    key={`${item.feature}-${item.target}-${index}`}
                  >
                    <div className="version-head">
                      <strong>
                        {FEATURE_LABEL[item.feature] ?? item.feature}
                      </strong>
                      <span className="candidate-meta">
                        {item.target === "org" ? "机构" : "个人"} · 已用{" "}
                        {item.used} · 剩余 {item.remaining ?? "不限"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="study-side">
          <section className="panel study-panel" aria-label="账号概览">
            <div className="panel-head">
              <h2 className="panel-title">账号概览</h2>
              <span className="tag">{ROLE_LABEL[me.role] ?? me.role}</span>
            </div>
            <DataRow label="姓名" value={me.user.name ?? "未设置"} />
            <DataRow
              label="学习年级"
              value={gradeLabel(me.user.gradeLevel) ?? "未设置"}
            />
            <DataRow label="工作区" value={`${me.workspaces.length} 个`} />
            <DataRow
              label="通知偏好"
              value={`${enabledPreferences} / ${PREFERENCE_ITEMS.length} 开启`}
            />
            <DataRow
              label="家长授权"
              value={hasGuardian ? "已关联家长账号" : "未关联"}
            />
          </section>

          <section className="panel study-panel" aria-label="快捷入口">
            <div className="panel-head">
              <h2 className="panel-title">快捷入口</h2>
            </div>
            <div
              className="study-actions"
              style={{ flexDirection: "column", alignItems: "stretch" }}
            >
              <Link className="btn" href="/settings/privacy">
                隐私与授权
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

          <p className="study-note">
            修改邮箱会退出其他设备；注销账号不可恢复，且需要先转移教学资产。
          </p>
        </aside>
      </div>

      <section
        className="panel study-panel danger-zone"
        style={{ marginTop: 16 }}
        aria-label="注销账号"
      >
        <div className="panel-head">
          <h2 className="panel-title" style={{ color: "var(--red-ink)" }}>
            注销账号
          </h2>
          <span className="status-stamp">不可恢复</span>
        </div>
        <p className="hint">
          注销会删除账号、个人工作区、学习记录与授权关系，且无法恢复。
          有教学资产或仍是机构唯一所有者时不能注销。
        </p>

        {blockersLoading ? (
          <LoadingState label="正在检查账号资产…" lines={2} />
        ) : blockers && BLOCKER_ITEMS.some((item) => blockers[item.key] > 0) ? (
          <>
            <p className="hint-danger">当前账号暂不能注销：</p>
            <ul className="version-list">
              {BLOCKER_ITEMS.filter((item) => blockers[item.key] > 0).map(
                (item) => (
                  <li className="version-item" key={item.key}>
                    <div className="version-head">
                      <strong>{item.label}</strong>
                      <span className="candidate-meta">
                        {blockers[item.key]} 项
                      </span>
                    </div>
                  </li>
                ),
              )}
            </ul>
            <p className="hint">
              请先转移或归档上述资产；机构唯一所有者需先移交所有权。
            </p>
          </>
        ) : blockers === null ? (
          <p className="error" role="alert">
            无法检查账号资产，请刷新页面后重试。
          </p>
        ) : deleteStage === "idle" ? (
          <>
            <div className="content-actions">
              <button
                className="btn btn-red"
                type="button"
                disabled={deleteBusy}
                onClick={() => void requestDeletion()}
              >
                {deleteBusy ? "发送中…" : "发送注销验证码"}
              </button>
            </div>
            {deleteError && (
              <p className="error" role="alert">
                {deleteError}
              </p>
            )}
          </>
        ) : (
          <form className="content-form" onSubmit={confirmDeletion}>
            <p className="hint">验证码已发送到 {deleteContact}。</p>
            <label className="field">
              <span className="label">注销验证码</span>
              <input
                className="input"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={deleteCode}
                placeholder="6 位验证码"
                disabled={deleteBusy}
                onChange={(event) => setDeleteCode(event.target.value)}
              />
            </label>
            {deleteDevCode && (
              <p className="dev-note">开发环境验证码：{deleteDevCode}</p>
            )}
            <label className="data-row">
              <span className="data-label">
                <input
                  type="checkbox"
                  checked={deleteConfirmed}
                  disabled={deleteBusy}
                  onChange={(event) => setDeleteConfirmed(event.target.checked)}
                />
                <span style={{ marginLeft: 8 }}>
                  我了解注销后数据不可恢复
                </span>
              </span>
            </label>
            {deleteError && (
              <p className="error" role="alert">
                {deleteError}
              </p>
            )}
            <div className="content-actions">
              <button
                className="btn btn-red"
                type="submit"
                disabled={
                  deleteBusy || !deleteConfirmed || deleteCode.trim().length < 4
                }
              >
                {deleteBusy ? "注销中…" : "确认注销"}
              </button>
              <button
                className="btn btn-ghost"
                type="button"
                onClick={cancelDeletion}
                disabled={deleteBusy}
              >
                取消
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
