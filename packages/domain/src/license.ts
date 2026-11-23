export type LicenseStatus = "unknown" | "valid" | "noncommercial" | "invalid";

export const LICENSE_STATUSES: readonly LicenseStatus[] = [
  "unknown",
  "valid",
  "noncommercial",
  "invalid",
];

/**
 * 许可可用性按分发形态判断：
 * - personal / noncommercial-pilot 允许 valid 与 noncommercial；
 * - commercial 只允许 valid。
 * 未确认（unknown）与无效（invalid）在任何形态下都不可用。
 */
export function licenseStatusesForScope(scope: string): LicenseStatus[] {
  return scope === "commercial" ? ["valid"] : ["valid", "noncommercial"];
}

export function isLicenseUsable(status: string, scope: string): boolean {
  return licenseStatusesForScope(scope).includes(status as LicenseStatus);
}

export function licenseStatusLabel(status: string): string {
  switch (status) {
    case "valid":
      return "授权有效";
    case "noncommercial":
      return "仅非商业";
    case "invalid":
      return "授权无效";
    default:
      return "授权未确认";
  }
}
