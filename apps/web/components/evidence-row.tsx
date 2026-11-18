import { Icon } from "./icons";

export type EvidenceLink = {
  attemptId: string;
  kpId: string;
  kpName: string | null;
  correct: boolean | null;
  role: string;
  occurredAt: string | null;
  annotations?: Array<{ id: string; body: string }>;
};

const ROLE_LABEL: Record<string, string> = {
  current: "当前题",
  historical: "历史作答",
  probe: "补测",
  contradiction: "反例",
};

export function EvidenceRow({ item }: { item: EvidenceLink }) {
  const icon =
    item.correct === true ? "check" : item.correct === false ? "x" : "alert";
  const markClass =
    item.correct === true ? " is-correct" : item.correct === false ? " is-wrong" : "";
  const tagClass =
    item.correct === true ? " tag-green" : item.correct === false ? " tag-red" : "";
  const tagText =
    item.correct === true ? "正确" : item.correct === false ? "错误" : "未判分";

  return (
    <div className="evidence-row">
      <span className={`mark${markClass}`}>
        <Icon name={icon} size={14} />
      </span>
      <div>
        <div>{item.kpName ?? item.kpId}</div>
        <div className="candidate-meta">
          {ROLE_LABEL[item.role] ?? item.role}
          {item.occurredAt
            ? ` · ${new Date(item.occurredAt).toLocaleDateString("zh-CN")}`
            : ""}
        </div>
        {item.annotations?.map((annotation) => (
          <p className="annotation-note" key={annotation.id}>
            {annotation.body}
          </p>
        ))}
      </div>
      <span className={`tag${tagClass}`}>{tagText}</span>
    </div>
  );
}
