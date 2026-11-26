/** 数据导出中心的共享类型与元数据；客户端可安全引用，不依赖数据库。 */
export type ExportDataset = "org" | "members" | "ai-usage";
export type ExportFormat = "csv" | "json";

export const EXPORT_DATASETS: Array<{
  id: ExportDataset;
  title: string;
  description: string;
}> = [
  {
    id: "org",
    title: "机构总览报表",
    description: "班级、学生、作业、作答与正确率，含每个班级一行明细。",
  },
  {
    id: "members",
    title: "成员名单",
    description: "成员姓名、邮箱、角色、状态与加入时间；含启用/禁用统计。",
  },
  {
    id: "ai-usage",
    title: "AI 用量与成本",
    description: "近 30 天调用量、Token、成本、错误率、按任务与模型分组。",
  },
];

const DATASET_IDS = EXPORT_DATASETS.map((item) => item.id);

export function isExportDataset(value: string): value is ExportDataset {
  return (DATASET_IDS as string[]).includes(value);
}

export function isExportFormat(value: string): value is ExportFormat {
  return value === "csv" || value === "json";
}

export type ExportHistoryEntry = {
  id: string;
  dataset: string;
  format: string;
  rows: number;
  actorName: string | null;
  createdAt: string;
};

export type ExportJobSummary = {
  id: string;
  dataset: string;
  format: string;
  status: string;
  rows: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type ExportOverview = {
  org: {
    classes: number;
    students: number;
    attempts: number;
    aiCostMicros: number;
  };
  members: {
    total: number;
    active: number;
    disabled: number;
  };
  aiUsage: {
    runs: number;
    costMicros: number;
  };
  history: ExportHistoryEntry[];
};

export function exportDatasetLabel(dataset: string): string {
  return EXPORT_DATASETS.find((item) => item.id === dataset)?.title ?? dataset;
}
