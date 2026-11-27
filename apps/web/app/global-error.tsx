"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-CN">
      <body>
        <main className="portal-choose">
          <div className="portal-choose-head">
            <h1>应用暂时不可用</h1>
            <p>页面骨架加载失败。请重试；如果持续出现，请查看服务端日志。</p>
            {error.digest && <p className="hint">请求编号：{error.digest}</p>}
            <button className="btn" onClick={reset} type="button">
              重试
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
