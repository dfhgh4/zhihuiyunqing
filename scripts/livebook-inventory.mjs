import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const SOURCE =
  process.env.LIVEBOOK_CONTENT ??
  "E:/kecheng/livebook/src/content/books.json";
const REPO = process.env.LIVEBOOK_REPO ?? "E:/kecheng/livebook";
const REPORT = "docs/reports/m5-livebook-inventory.json";

const SUBJECT_PREFIX = {
  wuli: "physics",
  huaxue: "chemistry",
  dili: "geography",
};

function subjectOf(bookId) {
  const prefix = bookId.split("-")[0];
  return SUBJECT_PREFIX[prefix] ?? "other";
}

function upstreamCommit() {
  try {
    return execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return null;
  }
}

async function run() {
  const raw = await readFile(SOURCE, "utf8");
  const books = JSON.parse(raw);

  const summary = {
    generatedAt: new Date().toISOString(),
    source: SOURCE,
    upstreamCommit: upstreamCommit(),
    sourceBytes: Buffer.byteLength(raw),
    books: 0,
    lessons: 0,
    subjects: {},
    byBook: [],
    physicsChemistryLessons: [],
  };

  for (const [bookId, book] of Object.entries(books)) {
    const subject = subjectOf(bookId);
    const lessons = Object.entries(book.lessons ?? {}).map(([lessonId, lesson]) => ({
      lessonId,
      title: lesson.title ?? "",
      section: lesson.sec ?? "",
      figure: lesson.fig ?? "",
    }));

    summary.books += 1;
    summary.lessons += lessons.length;
    summary.subjects[subject] = summary.subjects[subject] ?? {
      books: 0,
      lessons: 0,
    };
    summary.subjects[subject].books += 1;
    summary.subjects[subject].lessons += lessons.length;

    summary.byBook.push({
      bookId,
      subject,
      title: book.title ?? "",
      lessonCount: lessons.length,
    });

    if (subject === "physics" || subject === "chemistry") {
      for (const lesson of lessons) {
        summary.physicsChemistryLessons.push({
          bookId,
          bookTitle: book.title ?? "",
          subject,
          ...lesson,
        });
      }
    }
  }

  await mkdir("docs/reports", { recursive: true });
  await writeFile(REPORT, `${JSON.stringify(summary, null, 2)}\n`);

  console.log(
    `books=${summary.books} lessons=${summary.lessons} physics+chemistry=${summary.physicsChemistryLessons.length}`,
  );
  for (const [subject, counts] of Object.entries(summary.subjects)) {
    console.log(`${subject}: books=${counts.books} lessons=${counts.lessons}`);
  }
  console.log(`report: ${REPORT}`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
