export function MasteryBar({ value }: { value: number | null }) {
  const percent = Math.round((value ?? 0) * 100);
  return (
    <div className="mastery">
      <div className="mastery-bar">
        <div
          className={`mastery-fill${value !== null && value < 0.6 ? " is-low" : ""}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="mastery-num">
        {value === null ? "未知" : value.toFixed(2)}
      </span>
    </div>
  );
}

export function WeakBar({ value }: { value: number | null }) {
  return (
    <div className="weak-bar">
      <div
        className="weak-fill"
        style={{ width: `${Math.round((value ?? 0) * 100)}%` }}
      />
    </div>
  );
}
