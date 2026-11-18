import type { ReactNode } from "react";

export function PageActions({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`page-actions${className ? ` ${className}` : ""}`}>
      {children}
    </div>
  );
}
