import { requireSession } from "@/lib/auth";

import { PaperImportWorkspace } from "@/components/paper-import/paper-import-workspace";

export default async function TeacherPaperImportWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  const { id } = await params;
  const canPublish = ["owner", "admin", "content_editor"].includes(session.role);
  return (
    <PaperImportWorkspace
      importId={id}
      canPublish={canPublish}
      backHref="/teacher/question-bank"
      backLabel="返回校本题库"
    />
  );
}
