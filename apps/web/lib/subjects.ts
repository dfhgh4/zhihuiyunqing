export const SUBJECTS = [
  { id: "chinese", name: "语文" },
  { id: "math", name: "数学" },
  { id: "english", name: "英语" },
  { id: "physics", name: "物理" },
  { id: "chemistry", name: "化学" },
  { id: "biology", name: "生物" },
  { id: "history", name: "历史" },
  { id: "geography", name: "地理" },
  { id: "morals", name: "道德与法治" },
  { id: "science", name: "科学" },
] as const;

export type SubjectId = (typeof SUBJECTS)[number]["id"];

export const SUBJECT_NAME: Record<string, string> = Object.fromEntries(
  SUBJECTS.map((subject) => [subject.id, subject.name]),
);

export function subjectName(subjectId: string): string {
  return SUBJECT_NAME[subjectId] ?? subjectId;
}
