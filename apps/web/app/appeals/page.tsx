"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Appeal = {
  id: string;
  userName: string | null;
  targetType: string;
  targetId: string;
  reason: string;
  status: "open" | "accepted" | "rejected";
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

type Me = { role: string };
type AppealStatus = "open" | "accepted" | "rejected";

const STATUS_LABEL: Record<AppealStatus, string> = {
  open: "待处理",
  accepted: "已受理",
  rejected: "已驳回",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AppealsPage() {
  const [appeals, setAppeals] = useState<Appeal[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [targetType, setTargetType] = useState<"content" | "assignment">("content");
  const [targetId, setTargetId] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");

  const load = useCallback(async () => {
    const data = await api<{ appeals: Appeal[] }>("/api/appeals");
    setAppeals(data.appeals);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [appealData, meData] = await Promise.all([
          load(),
          api<Me>("/api/me"),
        ]);
        setMe(meData);
        void appealData;
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载申诉失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [load]);

  async function submit() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api("/api/appeals", {
        method: "POST",
        body: JSON.stringify({
          targetType,
          targetId: targetId.trim(),
          reason: reason.trim(),
        }),
      });
      setTargetId("");
      setReason("");
      await load();
      setStatus("申诉已提交，管理员处理后会在列表中显示结果");
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交申诉失败");
    } finally {
      setBusy(false);
    }
  }

  async function resolve(appealId: string, decision: "accepted" | "rejected") {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/admin/appeals/${appealId}/resolve`, {
        method: "POST",
        body: JSON.stringify({
          status: decision,
          resolution: resolution.trim() || (decision === "accepted" ? "已受理" : "不符合受理条件"),
        }),
      });
      setResolvingId(null);
      setResolution("");
      await load();
      setStatus("申诉状态已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "处理申诉失败");
    } finally {
      setBusy(false);
    }
  }

  const isAdmin = me?.role === "owner" || me?.role === "admin";

  if (loading) {
    return <LoadingState label="正在加载申诉…" lines={3} />;
  }

  return (
    <div>
      <PageHeader
        title="内容申诉"
        lede="对题目、作业或内容有异议时提交申诉；机构管理员可在本页处理。"
        actions={<span className="tag">{appeals.length} 条</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构后台
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/assignments">
          我的作业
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
          <h2 className="sheet-title">提交申诉</h2>
          <span className="sheet-note">仅本机构可见</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">对象类型</span>
            <select
              className="input"
              value={targetType}
              onChange={(event) =>
                setTargetType(event.target.value as "content" | "assignment")
              }
            >
              <option value="content">内容</option>
              <option value="assignment">作业</option>
            </select>
          </label>
          <label className="field">
            <span className="label">对象 ID</span>
            <input
              className="input"
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
              placeholder="题目/作业/内容 ID"
            />
          </label>
          <label className="field">
            <span className="label">申诉理由</span>
            <input
              className="input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="至少 5 个字"
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={submit}
              disabled={busy || !targetId.trim() || reason.trim().length < 5}
            >
              提交申诉
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">申诉列表</h2>
          <span className="sheet-note">按时间倒序</span>
        </div>
        {appeals.length === 0 ? (
          <p className="hint">还没有申诉记录。</p>
        ) : (
          <ul className="version-list">
            {appeals.map((appeal) => (
              <li className="version-item" key={appeal.id}>
                <div className="version-head">
                  <strong>
                    {appeal.targetType} / {appeal.targetId}
                  </strong>
                  <span className="candidate-meta">
                    {STATUS_LABEL[appeal.status]} · {appeal.userName ?? "学生"} ·{" "}
                    {formatDate(appeal.createdAt)}
                  </span>
                </div>
                <p className="version-text">{appeal.reason}</p>
                {appeal.resolution && (
                  <p className="hint">处理结果：{appeal.resolution}</p>
                )}
                {isAdmin && appeal.status === "open" && (
                  <div className="content-form">
                    {resolvingId === appeal.id ? (
                      <>
                        <label className="field">
                          <span className="label">处理说明</span>
                          <input
                            className="input"
                            value={resolution}
                            onChange={(event) => setResolution(event.target.value)}
                          />
                        </label>
                        <div className="content-actions">
                          <button
                            className="btn btn-sm"
                            type="button"
                            onClick={() => void resolve(appeal.id, "accepted")}
                            disabled={busy}
                          >
                            受理
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            type="button"
                            onClick={() => void resolve(appeal.id, "rejected")}
                            disabled={busy}
                          >
                            驳回
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            type="button"
                            onClick={() => setResolvingId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="content-actions">
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => setResolvingId(appeal.id)}
                        >
                          处理
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
