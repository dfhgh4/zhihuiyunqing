"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    fetch("/api/observability/client-error", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: error.message || "客户端未知错误",
        stack: error.stack,
        digest: error.digest,
        path: window.location.pathname,
      }),
    }).catch(() => {});
  }, [error]);

  return (
    <html lang="zh-CN">
      <body>
        <main style={{ maxWidth: 560, margin: "80px auto", padding: 24 }}>
          <h1 style={{ fontSize: 24, marginBottom: 12 }}>页面出错了</h1>
          <p style={{ color: "#555", marginBottom: 20 }}>
            错误已记录。可以重试，或返回上一页继续使用。
          </p>
          <button
            onClick={reset}
            style={{
              padding: "10px 18px",
              borderRadius: 8,
              border: "1px solid #111",
              background: "#111",
              color: "#fff",
              cursor: "pointer",
            }}
            type="button"
          >
            重试
          </button>
        </main>
      </body>
    </html>
  );
}
