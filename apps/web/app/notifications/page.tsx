"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

const TYPE_LABEL: Record<string, string> = {
  assignment: "作业",
  weekly_report: "周报",
  content_review: "内容审核",
  entitlement: "权益",
  handover: "教师交接",
};

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ items: NotificationItem[]; unread: number }>(
        "/api/notifications?limit=50",
      );
      setItems(data.items);
      setUnread(data.unread);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载通知失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function markRead(id?: string) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify(id ? { id } : {}),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新通知失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="站内通知"
        lede="作业发布、周报就绪与内容审核结果；通知只对本人可见。"
        actions={
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => markRead()}
            disabled={busy || unread === 0}
            type="button"
          >
            {unread === 0 ? "全部已读" : `全部标记已读（${unread}）`}
          </button>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在加载通知…" lines={4} />
      ) : items.length === 0 ? (
        <EmptyState
          title="暂无通知"
          description="作业发布或周报生成后，通知会出现在这里。"
        />
      ) : (
        <section className="sheet" aria-label="通知列表">
          {items.map((item) => (
            <article className="data-row" key={item.id}>
              <span className="data-label">
                {TYPE_LABEL[item.type] ?? item.type}
                {item.readAt === null && (
                  <span className="status-stamp" style={{ marginLeft: 8 }}>
                    未读
                  </span>
                )}
              </span>
              <span className="data-value">
                <strong>{item.title}</strong>
                {item.body ? <span className="hint"> {item.body}</span> : null}
                <span className="hint">
                  {" "}
                  {new Date(item.createdAt).toLocaleString("zh-CN")}
                </span>
                <span className="q-actions" style={{ marginTop: 8 }}>
                  {item.link && (
                    <Link className="btn btn-ghost btn-sm" href={item.link}>
                      查看
                    </Link>
                  )}
                  {item.readAt === null && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => markRead(item.id)}
                      disabled={busy}
                      type="button"
                    >
                      标记已读
                    </button>
                  )}
                </span>
              </span>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
