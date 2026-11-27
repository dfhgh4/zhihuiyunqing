import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export default function NotFound() {
  return (
    <div>
      <PageHeader
        eyebrow="404"
        title="没有找到这个页面"
        lede="链接可能已经失效，或你没有把地址复制完整。"
      />
      <EmptyState
        title="页面不存在"
        description="可以回到工作台，或继续完成今天的学习任务。"
        action={
          <>
            <Link className="btn" href="/">
              回到工作台
            </Link>
            <Link className="btn btn-ghost" href="/student">
              进入学习空间
            </Link>
          </>
        }
      />
    </div>
  );
}
