"use client";

import Link from "next/link";
import { useEffect } from "react";

import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/states";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div>
      <PageHeader
        eyebrow="页面异常"
        title="页面加载失败"
        lede="这次请求没有完成。可以重试，或回到工作台继续其他操作。"
      />
      <ErrorState
        message="页面暂时不可用，请稍后重试。"
        onRetry={reset}
        action={
          <Link className="btn btn-ghost btn-sm" href="/">
            回到工作台
          </Link>
        }
      />
      {error.digest && (
        <p className="hint" role="status">
          请求编号：{error.digest}
        </p>
      )}
    </div>
  );
}
