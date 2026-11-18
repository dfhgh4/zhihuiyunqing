export type Candidate = {
  kpId: string;
  kpName: string | null;
  depth: number;
  gap: number | null;
  rankingScore: number | null;
  directEvidenceCount: number;
  needsProbe: boolean;
  reason: string;
};

export function CandidateRow({
  candidate,
  rank,
}: {
  candidate: Candidate;
  rank: number;
}) {
  return (
    <div className="candidate-row">
      <span className="candidate-rank">{String(rank).padStart(2, "0")}</span>
      <div>
        <div className="candidate-name">
          {candidate.kpName ?? candidate.kpId}
          {candidate.needsProbe && <span className="tag">需要补测</span>}
        </div>
        <div className="candidate-meta">
          深度 {candidate.depth} · 证据 {candidate.directEvidenceCount} 条
          {candidate.gap === null
            ? " · 掌握度未知"
            : ` · 缺口 ${candidate.gap.toFixed(2)}`}
        </div>
      </div>
      <span className="candidate-score">
        {candidate.rankingScore === null
          ? "—"
          : candidate.rankingScore.toFixed(3)}
      </span>
    </div>
  );
}
