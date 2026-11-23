import { describe, expect, it } from "vitest";

import {
  isLicenseUsable,
  licenseStatusLabel,
  licenseStatusesForScope,
} from "../src/license";

describe("licenseStatusesForScope", () => {
  it("商业形态只允许有效授权", () => {
    expect(licenseStatusesForScope("commercial")).toEqual(["valid"]);
  });

  it("个人/非商业试点允许非商业授权", () => {
    expect(licenseStatusesForScope("personal")).toContain("noncommercial");
    expect(licenseStatusesForScope("noncommercial-pilot")).toContain(
      "noncommercial",
    );
  });
});

describe("isLicenseUsable", () => {
  it("未确认和无效授权始终不可用", () => {
    expect(isLicenseUsable("unknown", "personal")).toBe(false);
    expect(isLicenseUsable("invalid", "personal")).toBe(false);
  });

  it("商业形态拒绝非商业授权", () => {
    expect(isLicenseUsable("noncommercial", "commercial")).toBe(false);
    expect(isLicenseUsable("valid", "commercial")).toBe(true);
  });
});

describe("licenseStatusLabel", () => {
  it("输出双状态文字", () => {
    expect(licenseStatusLabel("valid")).toBe("授权有效");
    expect(licenseStatusLabel("unknown")).toBe("授权未确认");
  });
});
