"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type StatusPayload = {
  status: string;
  service: string;
  database: string;
  latencyMs: number;
  time: string;
};

export default function StatusPage() {
  const [data, setData] = useState<StatusPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setData(await api<StatusPayload>("/api/status"));
      } catch (err) {
        setError(err instanceof Error ? err.message : "状态检查失败");
      }
    })();
  }, []);

  return (
    <div>
      <PageHeader
        title="系统状态"
        lede="公开只读状态：数据库连通性与响应延迟。不展示任何租户数据。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/">
          返回首页
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {!error && !data && <LoadingState label="正在检查…" lines={2} />}

      {data && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">{data.status === "ok" ? "运行正常" : "服务降级"}</h2>
            <span className={`tag${data.status === "ok" ? " tag-green" : ""}`}>
              {data.status}
            </span>
          </div>
          <ul className="version-list">
            <li className="version-item">
              <div className="version-head">
                <strong>数据库</strong>
                <span className="candidate-meta">{data.database}</span>
              </div>
            </li>
            <li className="version-item">
              <div className="version-head">
                <strong>响应延迟</strong>
                <span className="candidate-meta">{data.latencyMs} ms</span>
              </div>
            </li>
            <li className="version-item">
              <div className="version-head">
                <strong>检查时间</strong>
                <span className="candidate-meta">
                  {new Date(data.time).toLocaleString("zh-CN")}
                </span>
              </div>
            </li>
          </ul>
        </section>
      )}
    </div>
  );
}
