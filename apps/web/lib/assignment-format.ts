export const ASSIGNMENT_STATUS_LABEL: Record<string, string> = {
  submitted: "已提交，等待批改",
  graded: "已批改",
  not_started: "未开始",
  in_progress: "进行中",
  returned: "已退回",
};

export function formatAssignmentDate(value: string | null): string {
  if (!value) return "未设置截止时间";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
