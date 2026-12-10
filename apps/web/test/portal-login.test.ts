import { describe, expect, it } from "vitest";

import {
  isValidSubject,
  normalizePhone,
  pickPortalDestination,
  PORTAL_HOME,
  type PortalMe,
} from "../lib/portal-login";

function me(
  activeOrgId: string,
  workspaces: PortalMe["workspaces"],
): PortalMe {
  const active = workspaces.find((item) => item.id === activeOrgId);
  return { activeOrgId, role: active?.role ?? "", workspaces };
}

describe("登录渠道与联系方式校验", () => {
  it("手机号会去掉空格与连字符", () => {
    expect(normalizePhone("+86 138-0013-8000")).toBe("+8613800138000");
    expect(normalizePhone("138 0013 8000")).toBe("13800138000");
  });

  it("邮箱渠道接受常规邮箱并忽略首尾空格", () => {
    expect(isValidSubject("email", " you@example.com ")).toBe(true);
    expect(isValidSubject("email", "student+tag@school.edu.cn")).toBe(true);
  });

  it("邮箱渠道拒绝缺少域名或 @ 的输入", () => {
    expect(isValidSubject("email", "")).toBe(false);
    expect(isValidSubject("email", "you@")).toBe(false);
    expect(isValidSubject("email", "you.example.com")).toBe(false);
    expect(isValidSubject("email", "@example.com")).toBe(false);
  });

  it("手机号渠道接受 6-20 位数字，可带 + 前缀与分隔符", () => {
    expect(isValidSubject("phone", "13800138000")).toBe(true);
    expect(isValidSubject("phone", "+86 138-0013-8000")).toBe(true);
    expect(isValidSubject("phone", "8613800138000")).toBe(true);
  });

  it("手机号渠道拒绝过短、过长与含字母的输入", () => {
    expect(isValidSubject("phone", "12345")).toBe(false);
    expect(isValidSubject("phone", "138001380001234567890")).toBe(false);
    expect(isValidSubject("phone", "1380013800a")).toBe(false);
    expect(isValidSubject("phone", "")).toBe(false);
  });
});

describe("四端登录后的工作区选择", () => {
  it("学员当前已在学校的学员工作区时直接进入学员端", () => {
    const destination = pickPortalDestination(
      "student",
      me("school-1", [
        { id: "school-1", type: "school", role: "student" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.student });
  });

  it("学员当前在个人空间但已加入学校时，先切到学校工作区", () => {
    const destination = pickPortalDestination(
      "student",
      me("personal-1", [
        { id: "personal-1", type: "personal", role: "owner" },
        { id: "school-1", type: "school", role: "student" },
      ]),
    );
    expect(destination).toEqual({
      ok: true,
      path: PORTAL_HOME.student,
      switchTo: "school-1",
    });
  });

  it("学员只有个人空间时留在个人空间的学员端", () => {
    const destination = pickPortalDestination(
      "student",
      me("personal-1", [
        { id: "personal-1", type: "personal", role: "owner" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.student });
  });

  it("教师在当前学校工作区可以直接进入教师端", () => {
    const destination = pickPortalDestination(
      "teacher",
      me("school-1", [
        { id: "school-1", type: "school", role: "teacher" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.teacher });
  });

  it("独立教师只有个人空间时也可以进入教师端", () => {
    const destination = pickPortalDestination(
      "teacher",
      me("personal-1", [
        { id: "personal-1", type: "personal", role: "owner" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.teacher });
  });

  it("教师当前是学生身份时会切换到自己的教师机构工作区", () => {
    const destination = pickPortalDestination(
      "teacher",
      me("school-1", [
        { id: "school-1", type: "school", role: "student" },
        { id: "training-1", type: "training", role: "teacher" },
      ]),
    );
    expect(destination).toEqual({
      ok: true,
      path: PORTAL_HOME.teacher,
      switchTo: "training-1",
    });
  });

  it("没有教师资格的账号停留在教师登录页并给出原因", () => {
    const destination = pickPortalDestination(
      "teacher",
      me("school-1", [
        { id: "school-1", type: "school", role: "student" },
        { id: "personal-1", type: "personal", role: "owner" },
      ]),
    );
    expect(destination.ok).toBe(false);
    if (!destination.ok) {
      expect(destination.error).toContain("教师端");
    }
  });

  it("机构所有者进入机构后台", () => {
    const destination = pickPortalDestination(
      "admin",
      me("school-1", [
        { id: "school-1", type: "school", role: "owner" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.admin });
  });

  it("机构后台会切换到有管理身份的培训机构工作区", () => {
    const destination = pickPortalDestination(
      "admin",
      me("personal-1", [
        { id: "personal-1", type: "personal", role: "owner" },
        { id: "training-1", type: "training", role: "admin" },
      ]),
    );
    expect(destination).toEqual({
      ok: true,
      path: PORTAL_HOME.admin,
      switchTo: "training-1",
    });
  });

  it("内容编辑可以进入内部机构的内容后台", () => {
    const destination = pickPortalDestination(
      "admin",
      me("internal-1", [
        { id: "internal-1", type: "internal", role: "content_editor" },
      ]),
    );
    expect(destination).toEqual({ ok: true, path: PORTAL_HOME.admin });
  });

  it("普通教师与个人空间所有者都不能进入机构后台", () => {
    const teacher = pickPortalDestination(
      "admin",
      me("school-1", [
        { id: "school-1", type: "school", role: "teacher" },
      ]),
    );
    expect(teacher.ok).toBe(false);

    const personal = pickPortalDestination(
      "admin",
      me("personal-1", [
        { id: "personal-1", type: "personal", role: "owner" },
      ]),
    );
    expect(personal.ok).toBe(false);
    if (!personal.ok) {
      expect(personal.error).toContain("机构后台权限");
    }
  });
});
