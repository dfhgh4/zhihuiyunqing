"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  CONTENT_LICENSE_LABEL,
  CONTENT_REVIEW_LABEL,
  CONTENT_SOURCE_LABEL,
  CONTENT_STATUS_LABEL,
  formatContentDate,
  snapshotText,
  type ContentDetail,
} from "@/lib/content-view";

export function ContentDetailView({ contentId }: { contentId: string }) {
  const [detail, setDetail] = useState<ContentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [licenseStatusDraft, setLicenseStatusDraft] = useState("unknown");
  const [nextText, setNextText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ content: ContentDetail }>(`/api/content/${contentId}`);
      setDetail(data.content);
      setLicenseStatusDraft(data.content.licenseStatus);
      setNextText(snapshotText(data.content.versions[0]?.snapshot ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载内容失败");
    } finally {
      setLoading(false);
    }
  }, [contentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(
    action: "submit" | "approve" | "reject" | "publish" | "archive",
  ) {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      let data: { content: ContentDetail };
      if (action === "submit") {
        data = await api(`/api/content/${detail.id}/submit`, { method: "POST" });
      } else if (action === "publish") {
        data = await api(`/api/content/${detail.id}/publish`, { method: "POST" });
      } else if (action === "archive") {
        data = await api(`/api/content/${detail.id}/archive`, { method: "POST" });
      } else {
        data = await api(`/api/content/${detail.id}/review`, {
          method: "POST",
          body: JSON.stringify({
            decision: action === "approve" ? "approved" : "rejected",
          }),
        });
      }
      setDetail(data.content);
      setStatus(
        action === "submit"
          ? "已提交审核"
          : action === "approve"
            ? "审核通过，可以发布"
            : action === "reject"
              ? "已驳回，回到草稿"
              : action === "publish"
                ? "已发布"
                : "已下架",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function updateLicense() {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${detail.id}/license`,
        {
          method: "PATCH",
          body: JSON.stringify({ licenseStatus: licenseStatusDraft }),
        },
      );
      setDetail(data.content);
      setLicenseStatusDraft(data.content.licenseStatus);
      setStatus("授权状态已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新授权状态失败");
    } finally {
      setBusy(false);
    }
  }

  async function saveVersion() {
    if (!detail || !nextText.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${detail.id}/versions`,
        {
          method: "POST",
          body: JSON.stringify({
            blocks: [{ type: "text", text: nextText.trim() }],
          }),
        },
      );
      setDetail(data.content);
      setNextText("");
      setStatus(`已保存 v${data.content.version}，需要重新审核`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存新版本失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载内容详情…" lines={4} />;
  if (error && !detail) return <ErrorState message={error} onRetry={load} />;
  if (!detail) return null;

  const latestVersion = detail.versions[0] ?? null;
  const latestApproved =
    latestVersion !== null &&
    detail.reviews.some(
      (review) =>
        review.contentVersionId === latestVersion.id &&
        review.status === "approved",
    );
  const publishedVersion = detail.versions.find(
    (version) => version.id === detail.publishedVersionId,
  );

  return (
    <div>
      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">{detail.title}</h2>
          <span className="tag">
            {CONTENT_STATUS_LABEL[detail.status] ?? detail.status}
          </span>
        </div>
        <p className="hint">
          类型 {detail.type} · 当前 v{detail.version} · 已发布{" "}
          {publishedVersion ? `v${publishedVersion.version}` : "—"} · 更新于{" "}
          {formatContentDate(detail.updatedAt)}
        </p>
        <p className="hint">
          来源 {CONTENT_SOURCE_LABEL[detail.source] ?? detail.source} · 许可说明{" "}
          {detail.license ?? "—"} · 授权状态{" "}
          {CONTENT_LICENSE_LABEL[detail.licenseStatus] ?? detail.licenseStatus}
        </p>

        <div className="content-actions">
          <select
            className="input"
            value={licenseStatusDraft}
            onChange={(event) => setLicenseStatusDraft(event.target.value)}
            aria-label="授权状态"
          >
            {Object.entries(CONTENT_LICENSE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={updateLicense}
            disabled={busy || licenseStatusDraft === detail.licenseStatus}
          >
            更新授权状态
          </button>
        </div>

        <div className="content-actions">
          {detail.lessonId && detail.status === "published" && (
            <Link className="btn btn-sm" href={`/learn/${detail.lessonId}`}>
              打开微课
            </Link>
          )}
          {detail.status === "draft" && (
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => runAction("submit")}
              disabled={busy}
            >
              提交审核
            </button>
          )}
          {detail.status === "review" && (
            <>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => runAction("approve")}
                disabled={busy}
              >
                审核通过
              </button>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => runAction("reject")}
                disabled={busy}
              >
                驳回
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => runAction("publish")}
                disabled={busy || !latestApproved}
                title={latestApproved ? "" : "需要先审核通过当前版本"}
              >
                发布
              </button>
            </>
          )}
          {detail.status === "published" && (
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => runAction("archive")}
              disabled={busy}
            >
              下架
            </button>
          )}
        </div>
        {detail.status === "review" && !latestApproved && (
          <p className="hint">当前版本还没有审核通过记录，发布按钮不可用。</p>
        )}

        <h3 className="content-subtitle">版本</h3>
        <ul className="version-list">
          {detail.versions.map((version) => (
            <li className="version-item" key={version.id}>
              <div className="version-head">
                <strong>v{version.version}</strong>
                <span className="candidate-meta">
                  {version.contentHash.slice(0, 10)} ·{" "}
                  {formatContentDate(version.createdAt)}
                </span>
                {version.id === detail.publishedVersionId && (
                  <span className="tag tag-green">已发布</span>
                )}
              </div>
              <p className="version-text">
                {snapshotText(version.snapshot) || "（空正文）"}
              </p>
            </li>
          ))}
        </ul>

        <h3 className="content-subtitle">审核记录</h3>
        {detail.reviews.length === 0 ? (
          <p className="hint">还没有审核记录。</p>
        ) : (
          <ul className="version-list">
            {detail.reviews.map((review) => (
              <li className="version-item" key={review.id}>
                <div className="version-head">
                  <strong>
                    {CONTENT_REVIEW_LABEL[review.status] ?? review.status}
                  </strong>
                  <span className="candidate-meta">
                    {formatContentDate(review.createdAt)}
                  </span>
                </div>
                {review.comment && (
                  <p className="version-text">{review.comment}</p>
                )}
              </li>
            ))}
          </ul>
        )}

        <h3 className="content-subtitle">保存为新版本</h3>
        <label className="field">
          <span className="label">新版本正文</span>
          <textarea
            className="input content-text"
            value={nextText}
            rows={4}
            maxLength={20000}
            onChange={(event) => setNextText(event.target.value)}
          />
        </label>
        <div className="content-actions">
          <button
            className="btn btn-sm"
            type="button"
            onClick={saveVersion}
            disabled={busy || !nextText.trim()}
          >
            保存为新版本
          </button>
        </div>
        <p className="hint">
          保存新版本会把内容退回草稿；已发布版本继续保留，可再次发布新版本。
        </p>
      </section>
    </div>
  );
}
