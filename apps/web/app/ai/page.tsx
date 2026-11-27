"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Entitlement = {
  feature: string;
  target: string;
  quota: number | null;
  used: number;
  remaining: number | null;
};

export default function AiLearningPage() {
  const [remaining, setRemaining] = useState<number | null | undefined>(undefined);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entitlementData, status] = await Promise.all([
        api<{ entitlements: Entitlement[] }>("/api/entitlements"),
        api<{ configured: boolean }>("/api/deeptutor/status"),
      ]);
      const row =
        entitlementData.entitlements.find(
          (item) => item.feature === "ai_tutor" && item.target === "user",
        ) ??
        entitlementData.entitlements.find((item) => item.feature === "ai_tutor");
      setRemaining(row ? row.remaining : null);
      setConfigured(status.configured);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 AI 学习空间失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState label="正在检查 AI 学习空间…" lines={3} />;

  return (
    <div>
      <PageHeader
        eyebrow="学员端 · AI 学习空间"
        title="AI 学习空间"
        lede="AI 只解释已有判分与诊断结论，不替代规则判断。进入后可以继续追问薄弱点。"
        actions={
          <span className="tag">
            {remaining === undefined
              ? "不限"
              : remaining === null
                ? "不限"
                : `剩余 ${remaining} 次`}
          </span>
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/student">
          返回学习首页
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/progress">
          查看学情
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">进入前确认</h2>
          <span className="sheet-note">
            {configured ? "服务已配置" : "服务未配置"}
          </span>
        </div>
        {configured ? (
          <>
            <ul className="version-list">
              <li className="version-item">
                <strong>身份会自动传递</strong>
                <p className="candidate-meta">
                  系统会签发一次性票据并跳转到 AI 学习空间，不需要再次登录。
                </p>
              </li>
              <li className="version-item">
                <strong>票据有效期很短</strong>
                <p className="candidate-meta">
                  如果打开失败，回到本页重试即可；不会重复扣除配额。
                </p>
              </li>
            </ul>
            <div className="content-actions">
              <a className="btn" href="/api/deeptutor/sso">
                进入 AI 学习空间
              </a>
            </div>
          </>
        ) : (
          <>
            <p className="hint">
              当前环境还没有配置 DeepTutor（缺少 DEEPTUTOR_* 环境变量）。配置完成后即可从这里进入。
            </p>
            <div className="content-actions">
              <Link className="btn btn-ghost" href="/student">
                返回学习首页
              </Link>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
