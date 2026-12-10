export type Role =
  | "owner"
  | "admin"
  | "teacher"
  | "student"
  | "parent"
  | "content_editor"
  | "support";

export type TenantContext = {
  orgId: string;
  userId: string;
  roles: Role[];
  orgPlan: string;
  requestId: string;
};

export type AppErrorCode =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "TENANT_MISMATCH"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "FEATURE_DISABLED"
  | "AI_UNAVAILABLE"
  | "AI_TIMEOUT"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: AppErrorCode, message: string, httpStatus = 500, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function assertRole(ctx: TenantContext, allowed: readonly Role[]): void {
  if (!ctx.roles.some((role) => allowed.includes(role))) {
    throw new AppError("FORBIDDEN", "当前角色无权执行该操作", 403);
  }
}

export function assertSameOrg(ctx: TenantContext, orgId: string): void {
  if (ctx.orgId !== orgId) {
    throw new AppError("TENANT_MISMATCH", "不能访问其他组织的数据", 403);
  }
}

export * from "./ai/gateway";
export * from "./ai/prompts";
export * from "./ai/paper-recognition";
export * from "./content-version";
export * from "./diagnosis";
export * from "./diagnostic-session";
export * from "./grading";
export * from "./hints";
export * from "./learning";
export * from "./license";
export * from "./mastery";
export * from "./misconceptions";
export * from "./openmaic";
export * from "./parent-summary";
export * from "./path";
export * from "./question-types";
export * from "./review";
