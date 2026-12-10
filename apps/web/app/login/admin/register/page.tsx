"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";
import { InlineError } from "@/components/states";
import { api } from "@/lib/client-api";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?\d{6,20}$/;

type OtpChannel = "email" | "phone";

function normalizePhone(value: string): string {
  return value.replace(/[\s-]/g, "");
}

export default function CreateOrgAccountPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [channel, setChannel] = useState<OtpChannel>("email");
  const [subject, setSubject] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [verifiedSubject, setVerifiedSubject] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isEmail = channel === "email";
  const subjectValue = isEmail ? subject.trim() : normalizePhone(subject);
  const subjectOk = isEmail
    ? EMAIL_PATTERN.test(subjectValue)
    : PHONE_PATTERN.test(subjectValue);
  const slugOk = SLUG_PATTERN.test(slug);
  const verified = verifiedSubject === subjectValue;
  const canSubmit =
    name.trim().length >= 2 && slugOk && subjectOk && (verified || code.length >= 4);

  function switchChannel(next: OtpChannel) {
    if (next === channel) return;
    setChannel(next);
    setSubject("");
    setCode("");
    setSentTo(null);
    setVerifiedSubject(null);
    setDevCode(null);
    setError(null);
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ devCode?: string }>("/api/auth/otp/send", {
        method: "POST",
        body: JSON.stringify({ channel, subject: subjectValue }),
      });
      setSentTo(subjectValue);
      setDevCode(result.devCode ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (!verified) {
        await api("/api/auth/otp/verify", {
          method: "POST",
          body: JSON.stringify({ channel, subject: subjectValue, code }),
        });
        setVerifiedSubject(subjectValue);
      }
      await api("/api/workspaces", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          slug,
          type: "school",
        }),
      });
      router.push("/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建机构失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-layout" data-portal="admin">
      <aside className="auth-aside">
        <Brand subtitle="创建机构账号" />

        <p className="auth-quote">
          先把机构建起来，
          <span>再邀请老师。</span>
        </p>

        <p className="auth-meta">
          机构后台 · 独立入口
          <br />
          创建者自动成为机构所有者
        </p>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <Link className="auth-back" href="/login/admin">
            <Icon name="arrow-left" size={14} />
            返回机构后台登录
          </Link>

          <h1>创建机构账号</h1>
          <p className="auth-lede">
            用管理员邮箱或手机号验证身份，填写机构信息。创建后自动进入机构后台，并成为机构所有者。
          </p>

          <div className="field">
            <label className="label" htmlFor="orgName">
              机构名称
            </label>
            <input
              className="input"
              id="orgName"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：知行实验学校"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="orgSlug">
              学校编码
            </label>
            <input
              className="input"
              id="orgSlug"
              value={slug}
              onChange={(event) => setSlug(event.target.value.toLowerCase())}
              placeholder="例如：zhixing-school"
              autoComplete="off"
            />
            <p className="hint auth-hint">
              学生登录时使用；小写字母、数字或连字符，2–32 位。
            </p>
          </div>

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
              {isEmail ? "管理员邮箱" : "管理员手机号"}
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

          {sentTo && (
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
            {!sentTo ? (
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
                onClick={submit}
                disabled={busy || !canSubmit}
                type="button"
              >
                {busy ? "创建中…" : "验证并创建机构"}
              </button>
            )}
          </div>

          {sentTo && (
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

          {sentTo && <p className="hint auth-hint">验证码已发送至 {sentTo}。</p>}

          <p className="hint auth-hint">
            已有机构？<Link href="/login/admin">返回机构后台登录</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
