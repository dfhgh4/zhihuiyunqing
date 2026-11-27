export type ContentItemSummary = {
  id: string;
  title: string;
  type: string;
  description: string | null;
  status: string;
  visibility: string;
  source: string;
  license: string | null;
  licenseStatus: string;
  version: number;
  publishedVersionId: string | null;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export type ContentVersion = {
  id: string;
  version: number;
  snapshot: unknown;
  contentHash: string;
  createdAt: string;
};

export type ContentReview = {
  id: string;
  contentVersionId: string;
  status: string;
  comment: string | null;
  reviewerId: string;
  createdAt: string;
};

export type ContentDetail = ContentItemSummary & {
  lessonId: string | null;
  versions: ContentVersion[];
  reviews: ContentReview[];
};

export const CONTENT_TYPE_OPTIONS = [
  { value: "micro_lesson", label: "微课" },
  { value: "interactive_lesson", label: "互动课" },
  { value: "question_set", label: "题组" },
  { value: "audio", label: "音频" },
  { value: "worksheet", label: "练习单" },
  { value: "report_template", label: "报告模板" },
];

export const CONTENT_SOURCE_OPTIONS = [
  { value: "teacher", label: "教师原创" },
  { value: "ai", label: "AI 生成" },
  { value: "upstream", label: "上游导入" },
  { value: "openmaic", label: "OpenMAIC" },
];

export const CONTENT_STATUS_FILTERS = [
  { value: "", label: "全部" },
  { value: "review", label: "待审核" },
  { value: "published", label: "已发布" },
  { value: "draft", label: "草稿" },
];

export const CONTENT_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  review: "待审核",
  published: "已发布",
  archived: "已下架",
};

export const CONTENT_SOURCE_LABEL: Record<string, string> = Object.fromEntries(
  CONTENT_SOURCE_OPTIONS.map((option) => [option.value, option.label]),
);

export const CONTENT_REVIEW_LABEL: Record<string, string> = {
  pending: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  changes_requested: "需要修改",
};

export const CONTENT_LICENSE_LABEL: Record<string, string> = {
  valid: "授权有效",
  noncommercial: "仅非商业",
  invalid: "授权无效",
  unknown: "授权未确认",
};

export function snapshotText(snapshot: unknown): string {
  const blocks = (snapshot as { blocks?: Array<Record<string, unknown>> })?.blocks;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .map((block) => {
      if (block.type === "text") return String(block.text ?? "");
      if (block.type === "formula") return `$$${String(block.latex ?? "")}$$`;
      if (block.type === "image") return "[图片]";
      if (block.type === "interactive") {
        return `[互动课 ${String(block.classroomId ?? "")}]`;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function formatContentDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
