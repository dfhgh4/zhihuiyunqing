"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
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
  target: string;
};

type Usage = { feature: string; costMicros: number; entries: number };

type Overview = {
  subscription: {
    id: string;
    planId: string;
    planName: string;
    status: string;
    provider: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
  } | null;
  plans: Array<{
    id: string;
    name: string;
    scope: string;
    priceCents: number;
    currency: string;
    billingPeriod: string;
    features: unknown;
  }>;
  entitlements: Entitlement[];
  usage: Usage[];
};

const FEATURE_LABEL: Record<string, string> = {
  diagnosis: "诊断",
  practice: "练习",
  ai: "AI 解释",
  ai_tutor: "AI 学习空间",
};

const STATUS_LABEL: Record<string, string> = {
  trialing: "试用中",
  active: "生效中",
  past_due: "已逾期",
  canceled: "已取消",
};

const PERIOD_LABEL: Record<string, string> = {
  month: "按月",
  year: "按年",
  once: "一次性",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function formatPrice(cents: number, currency: string): string {
  if (cents === 0) return "免费";
  return `${(cents / 100).toFixed(2)} ${currency}`;
}

function daysLeft(value: string): number {
  return Math.max(
    0,
    Math.ceil((new Date(value).getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
  );
}

export default function AdminLicensePage() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feature, setFeature] = useState("diagnosis");
  const [quota, setQuota] = useState("100");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api<Overview>("/api/admin/license"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载许可与用量失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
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
      setStatus("权益已保存（本月生效，可覆盖同来源配额）");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存权益失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载许可与用量…" lines={5} />;
  if (error && !data) {
    return (
      <div>
        <PageHeader eyebrow="机构端 · 许可与用量" title="许可与用量" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!data) return null;

  const usageEntries = data.usage.reduce((sum, item) => sum + item.entries, 0);

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 许可与用量"
        title="许可与用量"
        lede="查看当前套餐、权益配额与近 30 天用量；支付未启用，套餐开通与续费由运营线下处理。"
        actions={
          data.subscription ? (
            <span className="tag">
              {STATUS_LABEL[data.subscription.status] ?? data.subscription.status}
            </span>
          ) : (
            <span className="tag">未开通套餐</span>
          )
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/ai-usage">
          AI 用量
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/exports">
          数据导出
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="metric-strip" aria-label="许可概览">
        <div className="metric">
          <div className="metric-value">
            {data.subscription?.planName ?? "未开通"}
          </div>
          <div className="metric-label">当前套餐</div>
        </div>
        <div className="metric">
          <div className="metric-value">
            {data.subscription
              ? formatDate(data.subscription.currentPeriodEnd)
              : "—"}
          </div>
          <div className="metric-label">当前周期结束</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.entitlements.length}</div>
          <div className="metric-label">权益项</div>
        </div>
        <div className="metric">
          <div className="metric-value">{usageEntries}</div>
          <div className="metric-label">近 30 天用量</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="award" size={15} />
            </span>
            当前订阅
          </h2>
          <span className="sheet-note">只读</span>
        </div>
        {!data.subscription ? (
          <EmptyState
            as="h3"
            title="还没有开通套餐"
            description="当前使用默认权益；如需套餐与到期管理，请联系运营线下开通。"
          />
        ) : (
          <ul className="version-list">
            <li className="version-item">
              <div className="version-head">
                <strong>{data.subscription.planName}</strong>
                <span className="candidate-meta">
                  {STATUS_LABEL[data.subscription.status] ??
                    data.subscription.status}{" "}
                  · {data.subscription.provider}
                </span>
              </div>
              <p className="candidate-meta">
                {formatDate(data.subscription.currentPeriodStart)} –{" "}
                {formatDate(data.subscription.currentPeriodEnd)} · 剩余{" "}
                {daysLeft(data.subscription.currentPeriodEnd)} 天
              </p>
            </li>
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="target" size={15} />
            </span>
            权益配额
          </h2>
          <span className="sheet-note">{data.entitlements.length} 项</span>
        </div>
        {data.entitlements.length === 0 ? (
          <p className="hint">还没有机构权益配置；可在机构概览发放权益。</p>
        ) : (
          <ul className="version-list">
            {data.entitlements.map((item) => {
              const share =
                item.quota === null || item.quota === 0
                  ? 0
                  : Math.min(1, item.used / item.quota);
              return (
                <li className="version-item" key={item.id}>
                  <div className="version-head">
                    <strong>{FEATURE_LABEL[item.feature] ?? item.feature}</strong>
                    <span className="candidate-meta">
                      {item.used}/{item.quota ?? "不限"} · 剩余{" "}
                      {item.remaining ?? "不限"} · {item.source}
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    style={{
                      height: 8,
                      borderRadius: 999,
                      background: "var(--line)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.round(share * 100)}%`,
                        height: "100%",
                        background: "var(--brand)",
                      }}
                    />
                  </div>
                  <p className="candidate-meta">
                    {formatDate(item.periodStart)} – {formatDate(item.periodEnd)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="chart" size={15} />
            </span>
            近 30 天用量
          </h2>
          <span className="sheet-note">按功能汇总</span>
        </div>
        {data.usage.length === 0 ? (
          <p className="hint">暂无用量记录。</p>
        ) : (
          <ul className="version-list">
            {data.usage.map((item) => (
              <li className="version-item" key={item.feature}>
                <div className="version-head">
                  <strong>{FEATURE_LABEL[item.feature] ?? item.feature}</strong>
                  <span className="candidate-meta">
                    {item.entries} 次 ·{" "}
                    {(item.costMicros / 1_000_000).toFixed(4)} 元
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">发放 / 调整权益</h2>
          <span className="sheet-note">按月生效</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">功能</span>
            <select
              className="input"
              value={feature}
              onChange={(event) => setFeature(event.target.value)}
            >
              {Object.entries(FEATURE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">配额（留空表示不限）</span>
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
              {busy ? "保存中…" : "保存权益"}
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="layers" size={15} />
            </span>
            可用套餐
          </h2>
          <span className="sheet-note">支付未启用，仅作目录参考</span>
        </div>
        {data.plans.length === 0 ? (
          <p className="hint">暂无可展示的套餐。</p>
        ) : (
          <ul className="version-list">
            {data.plans.map((plan) => (
              <li className="version-item" key={plan.id}>
                <div className="version-head">
                  <strong>{plan.name}</strong>
                  <span className="candidate-meta">
                    {plan.scope === "org" ? "机构" : "个人"} ·{" "}
                    {formatPrice(plan.priceCents, plan.currency)} ·{" "}
                    {PERIOD_LABEL[plan.billingPeriod] ?? plan.billingPeriod}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
