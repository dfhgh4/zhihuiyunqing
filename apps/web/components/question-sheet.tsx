import type { ReactNode } from "react";

export function QuestionSheet({ children }: { children: ReactNode }) {
  return <section className="question-sheet">{children}</section>;
}
