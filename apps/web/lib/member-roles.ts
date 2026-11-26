/** 成员角色与状态常量；客户端组件可安全引用，不依赖数据库。 */
export const MEMBER_ROLES = [
  "owner",
  "admin",
  "teacher",
  "student",
  "parent",
  "content_editor",
  "support",
] as const;

export type MemberRole = (typeof MEMBER_ROLES)[number];
export type MemberStatus = "active" | "disabled";

export const MEMBER_ROLE_LABEL: Record<MemberRole, string> = {
  owner: "机构所有者",
  admin: "机构管理员",
  teacher: "教师",
  student: "学生",
  parent: "家长",
  content_editor: "内容编辑",
  support: "支持人员",
};

const STATUS_LABEL: Record<string, string> = {
  active: "正常",
  invited: "待激活",
  disabled: "已禁用",
};

export function memberStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

export type OrgMember = {
  membershipId: string;
  userId: string;
  name: string;
  email: string | null;
  role: string;
  status: string;
  joinedAt: string | null;
};

export type OrgMemberOverview = {
  members: OrgMember[];
  currentUserId: string;
  viewerRole: string;
  stats: {
    total: number;
    owners: number;
    teachers: number;
    students: number;
    disabled: number;
  };
};
