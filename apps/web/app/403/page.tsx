import Link from "next/link";

import { Brand } from "@/components/brand";
import { Icon } from "@/components/icons";

export default function ForbiddenPage() {
  return (
    <main className="portal-choose">
      <div className="portal-choose-head">
        <Brand subtitle="访问受限" />
        <h1 style={{ marginTop: 28 }}>当前工作区无权访问</h1>
        <p>
          这个页面需要机构教师或机构管理员身份。请切换到有权限的工作区，
          或回到你的学习空间继续。
        </p>
      </div>

      <section className="sheet" style={{ maxWidth: 560, width: "100%" }}>
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="shield" size={15} />
            </span>
            可以尝试
          </h2>
        </div>
        <ul className="version-list">
          <li className="version-item">
            <strong>切换工作区</strong>
            <p className="candidate-meta">
              如果账号同时属于个人空间与机构，可在页面右上角切换工作区后重试。
            </p>
          </li>
          <li className="version-item">
            <strong>联系机构管理员</strong>
            <p className="candidate-meta">
              确认你的成员角色是否包含教师、管理员或内容编辑权限。
            </p>
          </li>
        </ul>
        <div className="content-actions">
          <Link className="btn" href="/">
            回到我的工作台
          </Link>
          <Link className="btn btn-ghost" href="/student">
            进入学习空间
          </Link>
        </div>
      </section>
    </main>
  );
}
