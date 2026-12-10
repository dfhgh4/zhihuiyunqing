import katex from "katex";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  Math as DocxMath,
  MathFraction,
  MathRadical,
  MathRun,
  MathSubScript,
  MathSuperScript,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import JSZip from "jszip";
import PptxGenJS from "pptxgenjs";

export type ExportAsset = {
  role: string;
  dataUrl: string;
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
};

export type ExportQuestion = {
  id: string;
  stem: string;
  type: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  solution: string | null;
  difficulty: number;
  assets: ExportAsset[];
};

export type ExportOptions = {
  includeAnswers: boolean;
  pageSize: "A4" | "Letter";
  contentWidth: number;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function splitMath(source: string): Array<{ math: boolean; text: string }> {
  const pattern = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  const parts: Array<{ math: boolean; text: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ math: false, text: source.slice(lastIndex, match.index) });
    }
    const token = match[0];
    parts.push({
      math: true,
      text: token.startsWith("$$") ? token.slice(2, -2) : token.slice(1, -1),
    });
    lastIndex = match.index + token.length;
  }
  if (lastIndex < source.length) {
    parts.push({ math: false, text: source.slice(lastIndex) });
  }
  return parts;
}

function renderMathHtml(expression: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expression, {
      displayMode,
      output: "mathml",
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return escapeHtml(expression);
  }
}

function renderInlineHtml(source: string): string {
  return splitMath(source)
    .map((part) =>
      part.math
        ? renderMathHtml(part.text, false)
        : escapeHtml(part.text).replace(/\n/g, "<br/>"),
    )
    .join("");
}

export async function buildPdfBuffer(input: {
  title: string;
  questions: ExportQuestion[];
  options: ExportOptions;
}): Promise<Buffer> {
  const { chromium } = await import("playwright");
  const body = input.questions
    .map((question, index) => {
      const options =
        question.options.length > 0
          ? `<div class="options">${question.options
              .map(
                (option) =>
                  `<div class="option">${escapeHtml(option.key)}. ${renderInlineHtml(option.text)}</div>`,
              )
              .join("")}</div>`
          : "";
      const figures = question.assets
        .filter((asset) => asset.role !== "answer_figure")
        .map(
          (asset) =>
            `<img class="figure" src="${asset.dataUrl}" alt="题目配图" />`,
        )
        .join("");
      const answer = input.options.includeAnswers
        ? `<div class="answer"><strong>答案：</strong>${renderInlineHtml(question.answer || "—")}${
            question.solution
              ? `<div class="solution"><strong>解析：</strong>${renderInlineHtml(question.solution)}</div>`
              : ""
          }</div>`
        : "";
      return `<section class="question"><div class="q-head"><span class="q-no">${index + 1}.</span><span class="q-meta">难度 ${question.difficulty}</span></div><div class="q-stem">${renderInlineHtml(question.stem)}</div>${figures}${options}${answer}</section>`;
    })
    .join("");

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>${escapeHtml(input.title)}</title><style>
    @page { size: ${input.options.pageSize}; margin: 18mm 16mm; }
    body { font-family: "Songti SC", "SimSun", "Microsoft YaHei", serif; color: #161c18; font-size: 12pt; line-height: 1.7; }
    h1 { font-size: 18pt; text-align: center; margin: 0 0 18pt; letter-spacing: 0.06em; }
    .question { margin: 0 0 14pt; break-inside: avoid; }
    .q-head { display: flex; justify-content: space-between; color: #5d6861; font-size: 9pt; }
    .q-stem { margin: 2pt 0 6pt; max-width: ${input.options.contentWidth}mm; }
    .figure { display: block; max-width: 100%; max-height: 90mm; margin: 6pt 0; }
    .options { display: grid; grid-template-columns: 1fr 1fr; gap: 3pt 18pt; margin: 4pt 0 0 12pt; }
    .option { break-inside: avoid; }
    .answer { margin: 6pt 0 0; padding-top: 4pt; border-top: 1px dashed #c2beb1; font-size: 10.5pt; }
    .solution { margin-top: 2pt; white-space: pre-wrap; }
    .katex { font-size: 1em; }
  </style></head><body><h1>${escapeHtml(input.title)}</h1>${body}</body></html>`;

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const pdf = await page.pdf({
      format: input.options.pageSize,
      printBackground: true,
      preferCSSPageSize: true,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

const LATEX_SYMBOLS: Record<string, string> = {
  "\\pm": "±",
  "\\mp": "∓",
  "\\times": "×",
  "\\div": "÷",
  "\\cdot": "·",
  "\\le": "≤",
  "\\leq": "≤",
  "\\ge": "≥",
  "\\geq": "≥",
  "\\ne": "≠",
  "\\neq": "≠",
  "\\approx": "≈",
  "\\infty": "∞",
  "\\pi": "π",
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\theta": "θ",
  "\\angle": "∠",
  "\\triangle": "△",
  "\\parallel": "∥",
  "\\perp": "⊥",
  "\\circ": "°",
  "\\degree": "°",
  "\\rightarrow": "→",
  "\\leftarrow": "←",
  "\\Rightarrow": "⇒",
  "\\therefore": "∴",
  "\\because": "∵",
  "\\sum": "∑",
  "\\int": "∫",
  "\\in": "∈",
  "\\notin": "∉",
};

type DocxMathChild = MathRun | MathFraction | MathRadical | MathSuperScript | MathSubScript;

function findGroup(source: string, start: number): { content: string; end: number } | null {
  if (source[start] !== "{") return null;
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return { content: source.slice(start + 1, index), end: index + 1 };
      }
    }
  }
  return null;
}

function parseLatexMath(source: string): DocxMathChild[] {
  const children: DocxMathChild[] = [];
  let index = 0;
  let pending = "";
  const flush = () => {
    if (pending) {
      children.push(new MathRun(pending));
      pending = "";
    }
  };

  while (index < source.length) {
    const rest = source.slice(index);
    if (rest.startsWith("\\frac")) {
      const numerator = findGroup(source, index + 5);
      if (numerator) {
        const denominator = findGroup(source, numerator.end);
        if (denominator) {
          flush();
          children.push(
            new MathFraction({
              numerator: parseLatexMath(numerator.content),
              denominator: parseLatexMath(denominator.content),
            }),
          );
          index = denominator.end;
          continue;
        }
      }
    }
    if (rest.startsWith("\\sqrt")) {
      const group = findGroup(source, index + 5);
      if (group) {
        flush();
        children.push(new MathRadical({ children: parseLatexMath(group.content) }));
        index = group.end;
        continue;
      }
    }
    if ((rest.startsWith("^{") || rest.startsWith("_{")) && children.length > 0) {
      const group = findGroup(source, index + 1);
      if (group) {
        const base = children.pop();
        if (base) {
          if (rest.startsWith("^")) {
            children.push(
              new MathSuperScript({
                children: [base],
                superScript: parseLatexMath(group.content),
              }),
            );
          } else {
            children.push(
              new MathSubScript({
                children: [base],
                subScript: parseLatexMath(group.content),
              }),
            );
          }
          index = group.end;
          continue;
        }
      }
    }
    const command = Object.keys(LATEX_SYMBOLS).find((key) => rest.startsWith(key));
    if (command) {
      pending += LATEX_SYMBOLS[command]!;
      index += command.length;
      continue;
    }
    if (rest.startsWith("\\")) {
      const match = rest.match(/^\\[A-Za-z]+/);
      if (match) {
        pending += match[0].slice(1);
        index += match[0].length;
        continue;
      }
    }
    if (rest.startsWith("{") || rest.startsWith("}")) {
      index += 1;
      continue;
    }
    pending += source[index];
    index += 1;
  }
  flush();
  return children.length > 0 ? children : [new MathRun("")];
}

function docxInline(text: string): Array<TextRun | InstanceType<typeof DocxMath>> {
  return splitMath(text).map((part) => {
    if (!part.math) return new TextRun(part.text);
    return new DocxMath({ children: parseLatexMath(part.text) });
  });
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  return null;
}

export async function buildDocxBuffer(input: {
  title: string;
  questions: ExportQuestion[];
  options: ExportOptions;
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: input.title, bold: true, size: 36 })],
    }),
  ];

  input.questions.forEach((question, index) => {
    children.push(
      new Paragraph({
        spacing: { before: 240, after: 80 },
        children: [
          new TextRun({ text: `${index + 1}. `, bold: true }),
          new TextRun({ text: `难度 ${question.difficulty}`, color: "5D6861", size: 18 }),
        ],
      }),
      new Paragraph({
        spacing: { after: 100 },
        children: docxInline(question.stem),
      }),
    );

    for (const asset of question.assets.filter((item) => item.role !== "answer_figure")) {
      const size = pngDimensions(asset.bytes);
      const maxWidth = 440;
      const ratio = size ? size.height / size.width : 0.6;
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: "png",
              data: asset.bytes,
              transformation: {
                width: maxWidth,
                height: Math.round(maxWidth * ratio),
              },
            }),
          ],
        }),
      );
    }

    if (question.options.length > 0) {
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 80 },
          indent: { left: 240 },
          children: question.options.flatMap((option) => [
            new TextRun({ text: `${option.key}. ` }),
            ...docxInline(option.text),
            new TextRun({ text: "    " }),
          ]),
        }),
      );
    }

    if (input.options.includeAnswers) {
      children.push(
        new Paragraph({
          spacing: { before: 80 },
          children: [
            new TextRun({ text: "答案：", bold: true }),
            ...docxInline(question.answer || "—"),
          ],
        }),
      );
      if (question.solution) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: "解析：", bold: true }), ...docxInline(question.solution)],
          }),
        );
      }
    }
  });

  const document = new Document({
    sections: [{ children }],
  });
  return Packer.toBuffer(document);
}

export async function buildPptxBuffer(input: {
  title: string;
  questions: ExportQuestion[];
  options: ExportOptions;
}): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "K12 诊断引擎";
  pptx.subject = input.title;
  pptx.title = input.title;

  const cover = pptx.addSlide();
  cover.addText(input.title, {
    x: 0.6,
    y: 2.2,
    w: 12.1,
    h: 1.2,
    fontSize: 30,
    bold: true,
    align: "center",
    color: "161C18",
  });

  input.questions.forEach((question, index) => {
    const slide = pptx.addSlide();
    slide.addText(`第 ${index + 1} 题`, {
      x: 0.5,
      y: 0.3,
      w: 3,
      h: 0.5,
      fontSize: 20,
      bold: true,
      color: "2563EB",
    });
    slide.addText(question.stem.replace(/\$\$?/g, ""), {
      x: 0.5,
      y: 0.9,
      w: 12.2,
      h: 2.2,
      fontSize: 18,
      color: "161C18",
      valign: "top",
      breakLine: false,
    });
    const figure = question.assets.find((asset) => asset.role !== "answer_figure");
    if (figure) {
      slide.addImage({
        data: figure.dataUrl,
        x: 1.2,
        y: 3.2,
        w: 10.8,
        h: 3.6,
        sizing: { type: "contain", w: 10.8, h: 3.6 },
      });
    }
    if (question.options.length > 0) {
      slide.addText(
        question.options.map((option) => `${option.key}. ${option.text}`).join("\n"),
        {
          x: 0.6,
          y: 3.3,
          w: 12,
          h: 2,
          fontSize: 14,
          color: "3B4740",
          breakLine: false,
        },
      );
    }
    if (input.options.includeAnswers) {
      slide.addText(`答案：${question.answer || "—"}`, {
        x: 0.6,
        y: 6.7,
        w: 12,
        h: 0.5,
        fontSize: 12,
        color: "5D6861",
      });
    }
  });

  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}

export async function buildZipBuffer(input: {
  title: string;
  questions: ExportQuestion[];
  options: ExportOptions;
}): Promise<Buffer> {
  const zip = new JSZip();
  const manifest = {
    title: input.title,
    exportedAt: new Date().toISOString(),
    questions: input.questions.map((question, index) => ({
      index: index + 1,
      id: question.id,
      stem: question.stem,
      type: question.type,
      options: question.options,
      answer: question.answer,
      solution: question.solution,
      difficulty: question.difficulty,
      images: question.assets.map((asset) => `${index + 1}-${asset.role}.png`),
    })),
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  for (const [index, question] of input.questions.entries()) {
    for (const [assetIndex, asset] of question.assets.entries()) {
      zip.file(
        `${index + 1}-${asset.role}-${assetIndex + 1}.png`,
        asset.bytes,
      );
    }
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

export function imageSize(bytes: Uint8Array): { width: number; height: number } {
  return pngDimensions(bytes) ?? { width: 800, height: 600 };
}
