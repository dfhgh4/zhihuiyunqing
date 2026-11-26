import Link from "next/link";

import { Icon } from "./icons";

export function Brand({
  compact = false,
  subtitle,
  href = "/",
}: {
  compact?: boolean;
  subtitle?: string;
  href?: string;
}) {
  return (
    <Link
      className={`brand${compact ? " brand-compact" : ""}`}
      href={href}
      aria-label="K12 诊断引擎"
    >
      <span className="brand-mark" aria-hidden="true">
        <Icon name="cap" size={22} />
      </span>
      <span className="brand-text">
        <strong>K12 诊断引擎</strong>
        <small>{subtitle ?? "因材施教 · 精准诊断"}</small>
      </span>
    </Link>
  );
}
