export const STATUS_LABEL: Record<string, string> = {
  ready: "已定位根因候选",
  insufficient_evidence: "证据不足，需要补测",
  review: "需要人工复核",
  no_issue: "本题正确，无需诊断",
  failed: "诊断失败",
  pending: "诊断中",
};

const GREEN_STATUSES = new Set(["ready", "no_issue"]);
const RED_STATUSES = new Set(["insufficient_evidence", "review", "failed"]);

export function StatusStamp({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const className = GREEN_STATUSES.has(status)
    ? "status-stamp is-ready"
    : RED_STATUSES.has(status)
      ? "status-stamp"
      : "status-stamp is-neutral";

  return (
    <span className={className}>{label ?? STATUS_LABEL[status] ?? status}</span>
  );
}
