import Link from "next/link";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";

const LEARNING_ENTRIES = [
  {
    href: "/login/student",
    icon: "cap" as const,
    title: "学员端",
    description: "邮箱 / 手机号，或学校学号",
  },
  {
    href: "/login/parent",
    icon: "users" as const,
    title: "家长端",
    description: "邮箱验证码 · 查看已授权孩子的学习报告",
  },
  {
    href: "/login/teacher",
    icon: "clipboard" as const,
    title: "教师端",
    description: "邮箱验证码 · 班级、作业与学情",
  },
];

export default function LoginPage() {
  return (
    <div className="auth-layout">
      <aside className="auth-aside">
        <Brand subtitle="登录入口" />

        <p className="auth-quote">
          各进各的门，
          <span>各看各的数据。</span>
        </p>

        <p className="auth-meta">
          学员 · 家长 · 教师分别登录
          <br />
          机构后台使用独立入口
        </p>
      </aside>

      <main className="auth-panel">
        <div className="auth-form">
          <h1>选择登录入口</h1>
          <p className="auth-lede">
            学员、家长、教师从各自入口登录；机构后台不与学习工作台并列。
          </p>

          <nav className="auth-portals is-entries" aria-label="登录入口">
            {LEARNING_ENTRIES.map((entry) => (
              <Link className="auth-portal is-entry" href={entry.href} key={entry.href}>
                <Icon name={entry.icon} size={20} />
                <span className="auth-portal-body">
                  <strong>{entry.title}</strong>
                  <span>{entry.description}</span>
                </span>
                <Icon className="auth-portal-arrow" name="arrow-right" size={16} />
              </Link>
            ))}

            <div className="auth-divider">独立入口</div>

            <Link className="auth-portal is-entry is-admin" href="/login/admin">
              <Icon name="shield" size={20} />
              <span className="auth-portal-body">
                <strong>机构后台</strong>
                <span>机构所有者 / 管理员 / 内容编辑</span>
              </span>
              <Icon className="auth-portal-arrow" name="arrow-right" size={16} />
            </Link>

            <p className="hint auth-hint">
              还没有机构？
              <Link href="/login/admin/register">创建机构账号</Link>
            </p>
          </nav>
        </div>
      </main>
    </div>
  );
}
