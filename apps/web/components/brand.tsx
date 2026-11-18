import Link from "next/link";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link className={`brand${compact ? " brand-compact" : ""}`} href="/">
      <span className="brand-mark" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="brand-text">
        <strong>K12 诊断引擎</strong>
        <small>七年级数学 · 个人版</small>
      </span>
    </Link>
  );
}
