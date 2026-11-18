"use client";

import type { ReactNode } from "react";

export function LoadingState({
  label = "加载中…",
  lines = 4,
}: {
  label?: string;
  lines?: number;
}) {
  return (
    <div className="state-block state-loading" aria-busy="true" aria-live="polite">
      <p className="hint">{label}</p>
      <div className="skeleton-list" aria-hidden="true">
        {Array.from({ length: lines }).map((_, index) => (
          <div
            className={`skeleton-line${index === 0 ? " is-title" : ""}`}
            key={index}
          />
        ))}
      </div>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = "重试",
  action,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
}) {
  return (
    <div className="state-block state-error" role="alert">
      <p>{message}</p>
      {(onRetry || action) && (
        <div className="state-actions">
          {onRetry && (
            <button className="btn btn-ghost btn-sm" onClick={onRetry} type="button">
              {retryLabel}
            </button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

export function InlineError({ message }: { message: string }) {
  return (
    <p className="error" role="alert">
      {message}
    </p>
  );
}
