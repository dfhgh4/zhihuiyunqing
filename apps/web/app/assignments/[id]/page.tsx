"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { AssignmentWorkspace } from "@/components/assignment-workspace";
import { PageHeader } from "@/components/page-header";

export default function AssignmentDetailPage() {
  const params = useParams<{ id: string }>();

  return (
    <div>
      <PageHeader
        eyebrow="学员端 · 我的作业"
        title="作业详情"
        lede="客观题提交后自动判分；主观题由教师批改。"
        backHref="/assignments"
        backLabel="返回作业列表"
        actions={
          <Link className="btn btn-ghost btn-sm" href="/assignments">
            返回作业列表
          </Link>
        }
      />
      <AssignmentWorkspace assignmentId={params.id} />
    </div>
  );
}
