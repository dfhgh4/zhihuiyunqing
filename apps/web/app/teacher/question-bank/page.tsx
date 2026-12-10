import { PaperImportList } from "@/components/paper-import/paper-import-list";
import { QuestionBankPanel } from "@/components/paper-import/question-bank-panel";

export default function TeacherQuestionBankPage() {
  return (
    <div>
      <PaperImportList
        targetVisibility="org"
        basePath="/teacher/question-bank/imports"
        title="校本题库"
        lede="把本机构的试卷转成结构化题目。教师可切题、校对并提交审核；管理员审核发布后进入校本题库。"
      />
      <QuestionBankPanel
        title="校本题库管理"
        description="检索、校对和归档本机构题目；平台题只读展示。"
      />
    </div>
  );
}
