import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  lede,
  actions,
  eyebrow,
  backHref,
  backLabel,
}: {
  title: string;
  lede?: string;
  actions?: ReactNode;
  eyebrow?: string;
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <header className="page-header">
      <div>
        {backHref && (
          <Link className="page-back" href={backHref}>
            ← {backLabel ?? "返回"}
          </Link>
        )}
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {lede && <p className="page-lede">{lede}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
