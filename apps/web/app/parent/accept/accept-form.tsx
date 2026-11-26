"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/states";
import { api } from "@/lib/client-api";

type AcceptResult = {
  accepted: boolean;
  orgId: string;
  studentUserId: string;
  linkId: string;
  consentId: string;
};

export function AcceptForm({ initialToken }: { initialToken: string }) {
  const router = useRouter();
  const [token, setToken] = useState(initialToken);
  const [result, setResult] = useState<AcceptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<AcceptResult>("/api/guardian/accept", {
        method: "POST",
        body: JSON.stringify({ token: token.trim() }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "接受邀请失败");
    } finally {
      setBusy(false);
    }
  }

  async function openReports() {
    if (!result || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/workspaces/switch", {
        method: "POST",
        body: JSON.stringify({ orgId: result.orgId }),
      });
      router.push("/parent/reports");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换工作区失败");
      setBusy(false);
    }
  }

  return (
    <div className="standalone-page">
      <PageHeader
        eyebrow="家长端 · 授权"
        title="接受家长邀请"
        lede="确认后，你将获得该学生本周学习周报的查看权限。授权可随时由学生或你本人撤回。"
      />

      {error && <ErrorState message={error} />}

      {result ? (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">授权已生效</h2>
            <span className="tag tag-green">同意版本 parental-consent-v1</span>
          </div>
          <p className="hint">
            已绑定学生账号 {result.studentUserId.slice(0, 8)}…。切换到学生工作区后即可查看周报。
          </p>
          <div className="content-actions">
            <button className="btn" type="button" onClick={openReports} disabled={busy}>
              进入学生工作区查看周报
            </button>
          </div>
        </section>
      ) : (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">确认授权</h2>
            <span className="sheet-note">仅查看已授权学生的周报</span>
          </div>
          {!initialToken && (
            <label className="field">
              <span className="label">邀请链接中的 token</span>
              <input
                className="input"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="粘贴邀请链接中的 token"
              />
            </label>
          )}
          <p className="hint">
            我同意接收该学生的学习周报数据，并理解学生可以随时撤回授权。
          </p>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={accept}
              disabled={busy || !token.trim()}
            >
              {busy ? "正在确认…" : "同意并绑定"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
