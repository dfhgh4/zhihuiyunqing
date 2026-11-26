/** 共性错题详情的共享类型；页面可直接引用，不依赖数据库。 */
export type MistakeOptionStat = {
  key: string;
  text: string;
  count: number;
  share: number;
  isCorrect: boolean;
};

export type MistakeAnswerStat = {
  answer: string;
  count: number;
  share: number;
  students: number;
};

export type MistakeStudentStat = {
  userId: string;
  name: string;
  wrongAttempts: number;
  lastWrongAt: string | null;
};

export type MistakeMasteryRow = {
  kpId: string;
  name: string;
  average: number | null;
  evidenceCount: number;
};

export type QuestionMistakeDetail = {
  class: {
    id: string;
    name: string;
    grade: number;
    subjectId: string | null;
  };
  question: {
    id: string;
    stem: string;
    type: string;
    figureSvg: string | null;
    solution: string | null;
    correctAnswer: string | null;
    options: MistakeOptionStat[] | null;
    knowledgePoints: Array<{ id: string; name: string }>;
  };
  overview: {
    attempts: number;
    wrongAttempts: number;
    correctAttempts: number;
    wrongStudents: number;
    correctRate: number | null;
    firstWrongAt: string | null;
    lastWrongAt: string | null;
  };
  answers: MistakeAnswerStat[];
  students: MistakeStudentStat[];
  mastery: MistakeMasteryRow[];
};
