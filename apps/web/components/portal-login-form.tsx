"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";
import { InlineError } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  isValidSubject,
  normalizePhone,
  pickPortalDestination,
  PORTAL_HOME,
  type LoginPortal,
  type OtpChannel,
  type PortalDestination,
  type PortalMe,
} from "@/lib/portal-login";

export type { LoginPortal } from "@/lib/portal-login";

type PortalCopy = {
  subtitle: string;
  title: string;
  lede: string;
  hint: ReactNode;
  quote: ReactNode;
  meta: ReactNode;
};

const PORTAL_COPY: Record<LoginPortal, PortalCopy> = {
  student: {
    subtitle: "学员端登录",
    title: "学员端登录",
    lede: "使用邮箱或手机号验证码登录，首次登录自动创建个人学习空间。有学校学号也可以走学号登录。",
    hint: (
      <>
        有学校学号？
        <Link href="/student-login">使用学号登录</Link>
      </>
    ),
    quote: (
      <>
        先找到缺的那一步，
        <span>再补上。</span>
      </>
    ),
    meta: (
      <>
        学员端 · 诊断 · 练习 · 成长记录
        <br />
        个人学习与学校学习共用
      </>
    ),
  },
  parent: {
    subtitle: "家长端登录",
    title: "家长端登录",
    lede: "使用邮箱或手机号验证码登录，首次登录自动创建账号。只能查看孩子主动授权后的学习数据，授权可随时撤回。",
    hint: "还没有家长邀请？请孩子先在学员端的「家长授权」中发起邀请。",
    quote: (
      <>
        看见趋势，
        <span>再谈分数。</span>
      </>
    ),
    meta: (
      <>
        家长端 · 只读已授权的孩子数据
        <br />
        第一次登录会自动创建个人空间
      </>
    ),
  },
  teacher: {
    subtitle: "教师端登录",
    title: "教师端登录",
    lede: "使用邮箱或手机号验证码登录，首次登录自动创建账号。没有机构也可以独立使用教师端，进入后可创建自己的机构工作区。",
    hint: "已有机构？请让管理员把你的邮箱或手机号加入班级，登录后会直接进入机构工作区。",
    quote: (
      <>
        先看班级，
        <span>再决定讲什么。</span>
      </>
    ),
    meta: (
      <>
        教师端 · 班级 · 作业 · 学情
        <br />
        独立教师与机构教师均可使用
      </>
    ),
  },
  admin: {
    subtitle: "机构后台登录",
    title: "机构后台登录",
    lede: "使用邮箱或手机号验证码登录，首次登录自动创建账号。机构后台是独立入口，不与学员、家长、教师工作台并列。",
    hint: "仅机构所有者、管理员和内容编辑可以进入。",
    quote: (
      <>
        运营与教学，
        <span>分开管。</span>
      </>
    ),
    meta: (
      <>
        机构后台 · 独立入口
        <br />
        权益、成员、教研与审计
      </>
    ),
  },
};

/**
 * 学员优先进入学校工作区，其次是个人空间；
 * 家长直接进入家长端，并自动切到已授权孩子的工作区；
 * 教师与机构管理员先切换到对应机构工作区。
 * 账号没有对应身份时留在当前登录页并说明原因，不静默回退到学员端。
 */
async function resolveDestination(portal: LoginPortal): Promise<PortalDestination> {
  const me = await api<PortalMe>("/api/me");

  if (portal === "parent") {
    const data = await api<{ students: Array<{ orgId: string }> }>(
      "/api/parent/students",
    );
    const childOrgId = data.students[0]?.orgId;
    if (childOrgId && childOrgId !== me.activeOrgId) {
      await api("/api/workspaces/switch", {
        method: "POST",
        body: JSON.stringify({ orgId: childOrgId }),
      });
    }
    return { ok: true, path: PORTAL_HOME.parent };
  }

  const destination = pickPortalDestination(portal, me);
  if (destination.ok && destination.switchTo) {
    await api("/api/workspaces/switch", {
      method: "POST",
      body: JSON.stringify({ orgId: destination.switchTo }),
    });
  }
  return destination;
}

export function PortalLoginForm({ portal }: { portal: LoginPortal }) {
  const router = useRouter();
  const copy = PORTAL_COPY[portal];
  const [channel, setChannel] = useState<OtpChannel>("email");
  const [subject, setSubject] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const subjectOk = isValidSubject(channel, subject);
  const isEmail = channel === "email";

  function switchChannel(next: OtpChannel) {
    if (next === channel) return;
    setChannel(next);
    setSubject("");
    setCode("");
    setSent(false);
    setDevCode(null);
    setError(null);
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ devCode?: string }>("/api/auth/otp/send", {
        method: "POST",
        body: JSON.stringify({
          channel,
          subject: isEmail ? subject.trim() : normalizePhone(subject),
        }),
      });
      setSent(true);
      setDevCode(result.devCode ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({
          channel,
          subject: isEmail ? subject.trim() : normalizePhone(subject),
          code,
        }),
      });
      const destination = await resolveDestination(portal).catch(() => ({
        ok: false as const,
        error: "登录成功，但读取工作区失败，请刷新后重试。",
      }));
      if (!destination.ok) {
        setError(destination.error);
        return;
      }
      router.push(destination.path);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="auth-layout"
      data-portal={portal === "admin" ? "admin" : undefined}
    >
      <aside className="auth-aside">
        <Brand subtitle={copy.subtitle} />

        <p className="auth-quote">{copy.quote}</p>

        <p className="auth-meta">{copy.meta}</p>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <Link className="auth-back" href="/login">
            <Icon name="arrow-left" size={14} />
            返回登录入口
          </Link>

          <h1>{copy.title}</h1>
          <p className="auth-lede">{copy.lede}</p>

          <div className="auth-channel" role="group" aria-label="验证码接收方式">
            <button
              className={isEmail ? "is-active" : ""}
              type="button"
              aria-pressed={isEmail}
              onClick={() => switchChannel("email")}
            >
              邮箱
            </button>
            <button
              className={!isEmail ? "is-active" : ""}
              type="button"
              aria-pressed={!isEmail}
              onClick={() => switchChannel("phone")}
            >
              手机号
            </button>
          </div>

          <div className="field">
            <label className="label" htmlFor="subject">
              {isEmail ? "邮箱" : "手机号"}
            </label>
            <input
              className="input"
              id="subject"
              type={isEmail ? "email" : "tel"}
              inputMode={isEmail ? "email" : "tel"}
              autoComplete={isEmail ? "email" : "tel"}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder={isEmail ? "you@example.com" : "例如：13800138000"}
            />
          </div>

          {sent && (
            <div className="field">
              <label className="label" htmlFor="code">
                验证码
              </label>
              <input
                className="input"
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="6 位验证码"
              />
            </div>
          )}

          {error && <InlineError message={error} />}

          <div className="auth-actions">
            {!sent ? (
              <button
                className="btn btn-block"
                onClick={sendCode}
                disabled={busy || !subjectOk}
                type="button"
              >
                {busy ? "发送中…" : "发送验证码"}
              </button>
            ) : (
              <button
                className="btn btn-block"
                onClick={verify}
                disabled={busy || code.length < 4}
                type="button"
              >
                {busy ? "登录中…" : "登录 / 注册"}
              </button>
            )}
          </div>

          {sent && (
            <button
              className="btn btn-ghost btn-block auth-secondary"
              onClick={sendCode}
              disabled={busy}
              type="button"
            >
              重新发送
            </button>
          )}

          {devCode && <p className="dev-note">开发环境验证码：{devCode}</p>}

          <p className="hint auth-hint">{copy.hint}</p>

          {portal === "admin" && (
            <p className="hint auth-hint">
              还没有机构？
              <Link href="/login/admin/register">创建机构账号</Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
