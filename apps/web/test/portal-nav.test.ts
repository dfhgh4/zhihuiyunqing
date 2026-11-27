import { describe, expect, it } from "vitest";

import {
  filterPortalSections,
  resolveMobileNav,
  type PortalNavContext,
} from "../lib/portals";

function hrefs(ctx: PortalNavContext, portal: "student" | "parent" | "teacher" | "admin") {
  return filterPortalSections(portal, ctx).flatMap((section) =>
    section.items.map((item) => item.href),
  );
}

const owner: PortalNavContext = {
  role: "owner",
  orgType: "school",
  hasGuardian: false,
};

const contentEditor: PortalNavContext = {
  role: "content_editor",
  orgType: "school",
  hasGuardian: false,
};

const teacher: PortalNavContext = {
  role: "teacher",
  orgType: "school",
  hasGuardian: false,
};

describe("机构端导航权限", () => {
  it("内容编辑只看到内容教研与治理，不看到机构运营", () => {
    const links = hrefs(contentEditor, "admin");
    expect(links).toContain("/internal/content");
    expect(links).toContain("/internal/questions");
    expect(links).not.toContain("/admin/members");
    expect(links).not.toContain("/admin/lifecycle");
    expect(links).not.toContain("/admin/audit");
    expect(links).not.toContain("/admin/jobs");
  });

  it("机构所有者同时看到机构运营与内容教研", () => {
    const links = hrefs(owner, "admin");
    expect(links).toContain("/admin/members");
    expect(links).toContain("/admin/lifecycle");
    expect(links).toContain("/internal/content");
  });

  it("普通教师不能进入机构端导航", () => {
    expect(hrefs(teacher, "admin")).toEqual([]);
  });
});

describe("移动端底部导航", () => {
  it("学员端最多 5 项且包含首页、诊断与学情", () => {
    const items = resolveMobileNav("student", owner);
    expect(items.length).toBeLessThanOrEqual(5);
    const links = items.map((item) => item.href);
    expect(links).toContain("/student");
    expect(links).toContain("/diagnosis");
    expect(links).toContain("/progress");
  });

  it("教师端底部导航包含班级与作业", () => {
    const links = resolveMobileNav("teacher", teacher).map((item) => item.href);
    expect(links).toContain("/teacher/classes");
    expect(links).toContain("/teacher/assignments");
  });

  it("机构端不把内容运营放进底部导航", () => {
    const links = resolveMobileNav("admin", owner).map((item) => item.href);
    expect(links).toContain("/admin");
    expect(links).not.toContain("/internal/content");
  });

  it("内容编辑的底部导航过滤掉无权入口", () => {
    const links = resolveMobileNav("admin", contentEditor).map((item) => item.href);
    expect(links).not.toContain("/admin/members");
    expect(links).not.toContain("/admin/license");
  });
});
