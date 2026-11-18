"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Brand } from "@/components/brand";
import { InlineError } from "@/components/states";
import { api } from "@/lib/client-api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ devCode?: string }>("/api/auth/otp/send", {
        method: "POST",
        body: JSON.stringify({ channel: "email", subject: email }),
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
        body: JSON.stringify({ channel: "email", subject: email, code }),
      });
      router.push("/onboarding");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <Brand />

        <p className="auth-quote">
          先找到缺的那一步，
          <span>再补上。</span>
        </p>

        <p className="auth-meta">
          诊断驱动学习
          <br />
          个人自用版 · 数据按工作区隔离
        </p>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <h1>登录或创建个人空间</h1>
          <p className="auth-lede">
            使用邮箱验证码。第一次登录会自动创建 personal org，并写入免费权益。
          </p>

          <div className="field">
            <label className="label" htmlFor="email">
              邮箱
            </label>
            <input
              className="input"
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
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
                disabled={busy || !email}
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
                {busy ? "登录中…" : "登录"}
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

          {devCode && (
            <p className="dev-note">开发环境验证码：{devCode}</p>
          )}

          <p className="hint">
            学生没有手机号或邮箱？使用
            <Link href="/student-login"> 学号登录 / 激活</Link>。
          </p>
        </div>
      </main>
    </div>
  );
}
