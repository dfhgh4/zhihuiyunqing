import type { ReactNode } from "react";

export function EmptyState({
  title,
  description,
  action,
  as: Heading = "h2",
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  as?: "h2" | "h3";
  className?: string;
}) {
  return (
    <div className={`empty-state${className ? ` ${className}` : ""}`}>
      <Heading>{title}</Heading>
      {description && <p>{description}</p>}
      {action && <div className="empty-actions">{action}</div>}
    </div>
  );
}
