"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Binding = {
  upstreamBaseUrl: string;
  upstreamVersion: string;
  status: string;
  ownerKey: string;
} | null;

type Material = {
  materialId: string;
  filename: string | null;
  mime: string | null;
  bytes: number | null;
};

type Generation = {
  id: string;
  status: string;
  title: string;
  requirement: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  runId: string | null;
  state: string | null;
  warning: string | null;
  retryable: boolean;
  classroomId: string | null;
  url: string | null;
  contentId: string | null;
  createdAt: string;
};

const TERMINAL = new Set(["succeeded", "succeeded_with_warning", "failed", "cancelled", "paused"]);

export default function OpenmaicGenerationPage() {
  const [binding, setBinding] = useState<Binding>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [title, setTitle] = useState("");
  const [requirement, setRequirement] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bindingData, materialData] = await Promise.all([
        api<{ binding: Binding }>("/api/admin/openmaic/binding").catch(() => ({ binding: null })),
        api<{ materials: Material[] }>("/api/openmaic/materials").catch(() => ({ materials: [] })),
      ]);
      setBinding(bindingData.binding);
      setMaterials(materialData.materials);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 OpenMAIC 配置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!generation || TERMINAL.has(generation.status)) return;
    const timer = window.setInterval(() => {
      void api<{ generation: Generation }>(
        `/api/openmaic/generations/${generation.id}`,
      )
        .then((data) => setGeneration(data.generation))
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [generation]);

  async function create() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ generation: Generation }>("/api/openmaic/generations", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          requirement: requirement.trim(),
          materialIds: selected,
        }),
      });
      setGeneration(data.generation);
      setStatus("已提交生成任务，页面会自动轮询状态。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建生成任务失败");
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    if (!generation) return;
    setBusy(true);
    try {
      const data = await api<{ generation: Generation }>(
        `/api/openmaic/generations/${generation.id}/retry`,
        { method: "POST" },
      );
      setGeneration(data.generation);
      setStatus("已提交 retry，复用原 run。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "retry 失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="互动课生成"
        lede="提交 OpenMAIC 生成任务，轮询状态并 retry；产物进入内容审核，不自动发布。"
        actions={<span className="tag">{binding?.status ?? "未绑定"}</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/openmaic/materials">
          素材库
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          内容审核
        </Link>
      </PageActions>

      {loading && <LoadingState label="正在加载 OpenMAIC 配置…" lines={5} />}
      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {!loading && (
        <>
          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">绑定状态</h2>
              <span className="sheet-note">
                {binding ? `${binding.upstreamBaseUrl} · ${binding.upstreamVersion}` : "未配置"}
              </span>
            </div>
            {!binding && (
              <p className="hint">
                当前工作区还没有 OpenMAIC 绑定。请先在机构后台保存 upstream 地址与 owner 绑定，或确认
                `FEATURE_OPENMAIC_GENERATION=true`。
              </p>
            )}
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title">新建生成任务</h2>
              <span className="sheet-note">最多 10 个素材</span>
            </div>
            <div className="content-form">
              <label className="field">
                <span className="label">标题</span>
                <input
                  className="input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="例如：七年级勾股定理互动课"
                />
              </label>
              <label className="field">
                <span className="label">需求</span>
                <textarea
                  className="input"
                  rows={4}
                  value={requirement}
                  onChange={(event) => setRequirement(event.target.value)}
                  placeholder="描述场景数、引入、例题与互动要求"
                />
              </label>
              <div className="field">
                <span className="label">素材</span>
                {materials.length === 0 ? (
                  <p className="hint">素材库为空，可先在素材库上传图片/PDF。</p>
                ) : (
                  <div className="thread">
                    {materials.map((material) => (
                      <label className="data-row" key={material.materialId}>
                        <span>
                          <input
                            type="checkbox"
                            checked={selected.includes(material.materialId)}
                            onChange={(event) => {
                              setSelected((current) =>
                                event.target.checked
                                  ? [...current, material.materialId].slice(0, 10)
                                  : current.filter((id) => id !== material.materialId),
                              );
                            }}
                          />{" "}
                          {material.filename ?? material.materialId}
                        </span>
                        <span className="candidate-meta">
                          {material.mime ?? "—"} · {material.bytes ?? "—"} B
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="content-actions">
                <button
                  className="btn"
                  type="button"
                  disabled={busy || !binding || title.trim().length < 2 || requirement.trim().length < 5}
                  onClick={() => void create()}
                >
                  提交生成
                </button>
              </div>
            </div>
          </section>

          {generation && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title">{generation.title}</h2>
                <span className="tag">{generation.status}</span>
              </div>
              <p className="candidate-meta">
                runId {generation.runId ?? "—"} · 尝试 {generation.attempts}/{generation.maxAttempts} ·{" "}
                state {generation.state ?? "—"}
              </p>
              {generation.warning && <p className="hint">warning：{generation.warning}</p>}
              {generation.error && <p className="hint hint-danger">error：{generation.error}</p>}
              <div className="content-actions">
                {!TERMINAL.has(generation.status) && (
                  <span className="hint">生成中…页面每 3 秒刷新状态</span>
                )}
                {generation.retryable && (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void retry()}
                  >
                    重试原 run
                  </button>
                )}
                {generation.contentId && (
                  <Link className="btn btn-sm" href="/internal/content">
                    去审核产物
                  </Link>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
