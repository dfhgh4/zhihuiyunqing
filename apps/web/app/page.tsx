import { and, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { db, guardianLinks } from "@k12/db";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";
import { getSession, listWorkspaces } from "@/lib/auth";
import {
  PORTALS,
  canEnterAdmin,
  canEnterTeacher,
  portalList,
  type PortalId,
} from "@/lib/portals";

export const dynamic = "force-dynamic";

export default async function PortalHomePage() {
  const session = await getSession();
  if (!session) return <PublicLanding />;

  const workspaces = await listWorkspaces(session.userId);
  const active = workspaces.find((item) => item.id === session.orgId);

  const guardianRows = await db
    .select({ id: guardianLinks.id })
    .from(guardianLinks)
    .where(
      and(
        eq(guardianLinks.guardianUserId, session.userId),
        inArray(guardianLinks.status, ["active", "accepted"]),
      ),
    )
    .limit(1);

  const available: PortalId[] = ["student"];
  if (guardianRows.length > 0) available.push("parent");
  if (active && canEnterTeacher(active.role, active.type)) {
    available.push("teacher");
  }
  const canAdmin = active ? canEnterAdmin(active.role, active.type) : false;

  const first = available[0];
  if (available.length === 1 && first) {
    redirect(PORTALS[first].home);
  }

  const name = session.user.name ?? "同学";

  return (
    <main className="portal-choose">
      <div className="portal-choose-head">
        <Brand subtitle="选择你的工作台" />
        <h1 style={{ marginTop: 28 }}>你好，{name}</h1>
        <p>
          你的账号可以使用 {available.length} 个学习工作台。机构后台是独立入口，
          不与学习工作台并列切换。
        </p>
      </div>

      <div className="portal-choose-grid">
        {available.map((id) => {
          const meta = PORTALS[id];
          return (
            <Link className="portal-card" href={meta.home} key={id}>
              <span className="portal-card-icon">
                <Icon name={meta.icon} size={24} />
              </span>
              <strong>{meta.name}</strong>
              <span>{meta.description}</span>
              <span className="hint">{meta.highlights[0]}</span>
            </Link>
          );
        })}
      </div>

      {canAdmin && (
        <Link className="portal-choose-admin" href="/admin">
          <Icon name="shield" size={16} />
          进入机构后台
        </Link>
      )}

      <p className="portal-choose-foot">
        当前工作区：{active?.name ?? "个人空间"}
      </p>
    </main>
  );
}

function PublicLanding() {
  return (
    <main className="landing page">
      <header className="landing-nav">
        <Brand subtitle="因材施教 · 精准诊断" />
        <div className="landing-nav-actions">
          <Link className="btn btn-ghost btn-sm" href="/student-login">
            学生学号登录
          </Link>
          <Link className="btn btn-sm" href="/login">
            登录 / 注册
          </Link>
        </div>
      </header>

      <section className="landing-hero">
        <div>
          <span className="landing-badge">
            <Icon name="spark" size={14} />
            先判分，再找缺口
          </span>
          <h1 className="hero-title">
            让每一道错题，
            <br />
            都指向真正的缺口。
          </h1>
          <p className="hero-lede">
            面向学员、家长、教师与机构的 K12 学习诊断平台。
            客观题确定性判分，沿先修链定位卡点；证据不足时先补测，不猜根因。
          </p>
          <div className="hero-actions">
            <Link className="btn" href="/login">
              进入学习平台
              <Icon name="arrow-right" size={16} />
            </Link>
            <Link className="btn btn-ghost" href="/student-login">
              学生用学号登录
            </Link>
          </div>
          <div className="landing-facts">
            <span>
              <strong>学习与后台分离</strong>
              学员 / 家长 / 教师 + 机构后台
            </span>
            <span>
              <strong>证据驱动</strong>
              不虚构置信度，不按排名施压
            </span>
            <span>
              <strong>数据隔离</strong>
              按工作区与角色授权
            </span>
          </div>
        </div>

        <aside className="landing-card" aria-label="诊断报告示例">
          <div className="landing-card-head">
            <span className="tag">诊断报告 · 示例</span>
            <span className="hint">七年级数学</span>
          </div>
          <h2>有理数的加法法则</h2>
          <p className="hint">
            作答错误 → 沿先修链回溯 → 发现「绝对值」掌握度未知。
          </p>
          <div className="landing-thread">
            <div className="landing-node is-target">
              <span className="landing-dot" />
              <div>
                <strong>有理数的加法法则</strong>
                <span>目标知识点 · 当前错题</span>
              </div>
              <span className="tag tag-red">待补</span>
            </div>
            <div className="landing-node">
              <span className="landing-dot" />
              <div>
                <strong>绝对值的概念</strong>
                <span>掌握度未知 · 建议补测</span>
              </div>
              <span className="tag">补测</span>
            </div>
            <div className="landing-node">
              <span className="landing-dot" />
              <div>
                <strong>正数与负数的概念</strong>
                <span>已掌握 · 可作为证据</span>
              </div>
              <span className="tag tag-green">已掌握</span>
            </div>
          </div>
          <div className="landing-card-foot">
            <Icon name="check" size={16} />
            证据不足 → 先补测，再下结论
          </div>
        </aside>
      </section>

      <section className="landing-portals" aria-label="学习工作台与机构后台">
        {portalList().map((id) => {
          const meta = PORTALS[id];
          return (
            <div className="landing-portal" key={id}>
              <span className={`landing-portal-icon is-${id}`}>
                <Icon name={meta.icon} size={22} />
              </span>
              <strong>{meta.name}</strong>
              <span>{meta.description}</span>
            </div>
          );
        })}
      </section>

      <footer className="landing-foot">
        <span>K12 诊断引擎 · 学习成长平台</span>
        <span>数据按工作区隔离 · 内容发布前需审核</span>
      </footer>
    </main>
  );
}
