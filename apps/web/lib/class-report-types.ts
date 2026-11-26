/** 班级报告的共享类型；页面可直接引用，不依赖数据库。 */
export type ClassReportClass = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
};

export type ClassReportCommonMistake = {
  questionId: string;
  stem: string;
  type: string;
  wrongStudents: number;
  wrongAttempts: number;
  knowledgePointNames: string[];
};

export type ClassReportWeakKnowledgePoint = {
  id: string;
  name: string;
  chapter: string | null;
  average: number;
  evidenceCount: number;
};

export type ClassReport = {
  class: ClassReportClass;
  generatedAt: string;
  overview: {
    students: number;
    assignments: number;
    attempts: number;
    wrongAttempts: number;
    correctRate: number | null;
  };
  assignments: {
    total: number;
    published: number;
    submitted: number;
    graded: number;
    completionRate: number | null;
  };
  masteryDistribution: {
    low: number;
    mid: number;
    high: number;
    unknown: number;
    total: number;
  };
  weakKnowledgePoints: ClassReportWeakKnowledgePoint[];
  commonMistakes: ClassReportCommonMistake[];
};
