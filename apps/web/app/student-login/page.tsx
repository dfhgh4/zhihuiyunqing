"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";
import { InlineError } from "@/components/states";
import { api } from "@/lib/client-api";

type Mode = "login" | "activate";

export default function StudentLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [orgSlug, setOrgSlug] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === "activate") {
        await api("/api/auth/student/activate", {
          method: "POST",
          body: JSON.stringify({
            orgSlug: orgSlug.trim(),
            studentCode: studentCode.trim(),
            activationCode: activationCode.trim(),
            password,
          }),
        });
      } else {
        await api("/api/auth/student/login", {
          method: "POST",
          body: JSON.stringify({
            orgSlug: orgSlug.trim(),
            studentCode: studentCode.trim(),
            password,
          }),
        });
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  const canSubmit =
    orgSlug.trim().length >= 2 &&
    studentCode.trim().length >= 2 &&
    password.length >= (mode === "activate" ? 8 : 1) &&
    (mode === "login" || activationCode.trim().length >= 8);

  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <Brand subtitle="学生学号登录" />

        <p className="auth-quote">
          用学号进入班级，
          <span>完成今天的作业。</span>
        </p>

        <p className="auth-meta">
          学生账号不需要手机号
          <br />
          学号 + 激活码由教师发放
        </p>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <h1>{mode === "login" ? "学号登录" : "激活学生账号"}</h1>
          <p className="auth-lede">
            {mode === "login"
              ? "输入学校编码、学号和密码。学校编码由教师提供。"
              : "首次使用需要学校编码、学号、一次性激活码，并设置至少 8 位密码。"}
          </p>

          <div className="content-actions" role="group" aria-label="切换模式">
            <button
              className={`btn btn-sm${mode === "login" ? "" : " btn-ghost"}`}
              type="button"
              aria-pressed={mode === "login"}
              onClick={() => setMode("login")}
            >
              已激活登录
            </button>
            <button
              className={`btn btn-sm${mode === "activate" ? "" : " btn-ghost"}`}
              type="button"
              aria-pressed={mode === "activate"}
              onClick={() => setMode("activate")}
            >
              首次激活
            </button>
          </div>

          <div className="field">
            <label className="label" htmlFor="orgSlug">
              学校编码
            </label>
            <input
              className="input"
              id="orgSlug"
              value={orgSlug}
              onChange={(event) => setOrgSlug(event.target.value)}
              placeholder="例如：demo-school"
              autoComplete="organization"
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="studentCode">
              学号
            </label>
            <input
              className="input"
              id="studentCode"
              value={studentCode}
              onChange={(event) => setStudentCode(event.target.value)}
              placeholder="例如：2026001"
              autoComplete="username"
            />
          </div>

          {mode === "activate" && (
            <div className="field">
              <label className="label" htmlFor="activationCode">
                一次性激活码
              </label>
              <input
                className="input"
                id="activationCode"
                value={activationCode}
                onChange={(event) => setActivationCode(event.target.value)}
                placeholder="教师发放的激活码"
              />
            </div>
          )}

          <div className="field">
            <label className="label" htmlFor="password">
              密码
            </label>
            <input
              className="input"
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={mode === "activate" ? "至少 8 位" : "登录密码"}
              autoComplete={mode === "activate" ? "new-password" : "current-password"}
            />
          </div>

          {error && <InlineError message={error} />}

          <div className="auth-actions">
            <button
              className="btn btn-block"
              onClick={submit}
              disabled={busy || !canSubmit}
              type="button"
            >
              {busy
                ? "处理中…"
                : mode === "login"
                  ? "登录"
                  : "激活并进入"}
            </button>
          </div>

          <p className="hint">
            教师或家长使用邮箱验证码登录，返回 <Link href="/login">邮箱登录</Link>。
          </p>

          <div className="auth-portals">
            <Link className="auth-portal" href="/login">
              <Icon name="users" size={18} />
              <span>
                <strong>家长 / 教师 / 机构登录</strong>
                <br />
                使用邮箱验证码，登录后选择对应工作台
              </span>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
