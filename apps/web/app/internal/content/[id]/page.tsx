"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { ContentDetailView } from "@/components/content-detail-view";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";

export default function ContentDetailPage() {
  const params = useParams<{ id: string }>();

  return (
    <div>
      <PageHeader
        eyebrow="内容运营 · 内容详情"
        title="内容详情"
        lede="修改生成新版本，审核通过后才能发布；已发布版本不可原地修改。"
        backHref="/internal/content"
        backLabel="返回内容库"
      />
      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          返回内容库
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/questions">
          题库审核
        </Link>
      </PageActions>
      <ContentDetailView contentId={params.id} />
    </div>
  );
}
