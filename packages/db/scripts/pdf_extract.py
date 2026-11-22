"""PDF 教材正文抽取器（PyMuPDF）。

输出 JSON：
  {
    "ok": true,
    "pageCount": 202,
    "textChars": 113810,
    "lowTextPages": 1,
    "tocPages": [5, 6, 7],
    "offset": 7,                 # pdfPage = 印刷页码 + offset（1-based）
    "tocEntries": [
      {"kind": "chapter|section|practice", "number": "1.1", "title": "...", "page": 2}
    ],
    "pages": [{"pdfPage": 1, "text": "..."}]
  }

用法：
  python pdf_extract.py --pdf <path> [--out report.json]

只做文本层抽取，不包含 OCR；扫描版教材会体现为低文本页比例高。
"""

import argparse
import json
import re
import sys

import pymupdf

pymupdf.TOOLS.mupdf_display_errors(False)

FULLWIDTH = str.maketrans(
    "０１２３４５６７８９．＂＃＄％＆＇（）＊＋，－／：；＜＝＞？＠［＼］＾＿｀｛｜｝～",
    "0123456789.\"#$%&'()*+,-/:;<=>?@[\\]^_`{|}~",
)
FOOTER_KEYWORDS = ("仅供个人学习使用", "侵权必究", "人民教育出版社")
CHAPTER_RE = re.compile(r"^第\s*(\d+|[一二三四五六七八九十百]+)\s*章\s*(.*)$")
CHAPTER_CN_RE = re.compile(r"^([一二三四五六七八九十]+)[、．.]\s*(.+)$")
SECTION_RE = re.compile(r"^(\d+(?:\.\d+)+)\s*(.+)$")
PRACTICE_RE = re.compile(r"^综合与实践\s*(.+)$")
PAGE_NO_RE = re.compile(r"^\d{1,3}$")
DOT_PAGE_RE = re.compile(r"^(.*?)[\s]*(?:[.．·…]+[\s]*){2,}(\d{1,3})\s*$")
TRAILING_PAGE_RE = re.compile(r"^(.*?)\s+(\d{1,3})\s*$")
CJK_RE = re.compile(r"[^\u4e00-\u9fffA-Za-z0-9]+")
ENTRY_PREFIX_RE = re.compile(
    r"^(第\s*(\d+|[一二三四五六七八九十百]+)\s*章|[一二三四五六七八九十]+[、．.]|\d+(?:\.\d+)+|综合与实践)"
)


def normalize(text: str) -> str:
    # PostgreSQL text 不接受 NUL 字节；零宽字符会破坏章节号解析。
    cleaned = re.sub(r"[\u200b-\u200d\ufeff]", "", text)
    return cleaned.translate(FULLWIDTH).replace("\x00", "")


def title_core(title: str) -> str:
    core = re.sub(r"^第[一二三四五六七八九十百]+章", "", title)
    core = re.sub(r"^[一二三四五六七八九十]+[、．.]", "", core)
    core = re.sub(r"^\d+(?:\.\d+)+", "", core)
    core = re.sub(r"^综合与实践", "", core)
    core = CJK_RE.sub("", core)
    return core


def normalize_toc_line(line: str) -> str:
    """统一目录页的分隔符：部分教材用 “!”/“"” 代替空格与点号。"""
    line = line.replace("\u3000", " ")
    line = re.sub(r'(?<=\d)"(?=\d)', ".", line)
    line = line.replace('"', ".").replace("!", " ")
    line = re.sub(r"[\u200b-\u200d\ufeff]", "", line)
    line = re.sub(r"\s+", " ", line).strip()
    return line


def split_page(line: str) -> tuple[str, int | None]:
    """拆出行尾页码：支持点线引导页与空格分隔页。"""
    match = DOT_PAGE_RE.match(line)
    if match and match.group(1).strip():
        return match.group(1).strip(), int(match.group(2))
    match = TRAILING_PAGE_RE.match(line)
    if match and match.group(1).strip():
        prefix = match.group(1).strip()
        if ENTRY_PREFIX_RE.match(prefix):
            return prefix, int(match.group(2))
    return line, None


def classify_entry(line: str) -> dict | None:
    chapter = CHAPTER_RE.match(line)
    if chapter:
        return {"kind": "chapter", "number": chapter.group(1), "title": line}
    chapter_cn = CHAPTER_CN_RE.match(line)
    if chapter_cn:
        return {"kind": "chapter", "number": chapter_cn.group(1), "title": line}
    section = SECTION_RE.match(line)
    if section:
        return {"kind": "section", "number": section.group(1), "title": line}
    practice = PRACTICE_RE.match(line)
    if practice:
        return {"kind": "practice", "number": None, "title": line}
    return None


def page_entry_score(text: str) -> int:
    score = 0
    for raw in text.splitlines():
        line = normalize_toc_line(raw)
        if not line or any(keyword in line for keyword in FOOTER_KEYWORDS):
            continue
        prefix, _ = split_page(line)
        if classify_entry(prefix):
            score += 1
    return score


def parse_toc(pages: list[str]) -> tuple[list[int], list[dict]]:
    toc_pages: list[int] = []
    for index, text in enumerate(pages):
        if index > 30:
            break
        if "目录" in re.sub(r"[\s\u3000]", "", text):
            toc_pages.append(index)

    # 目录页可能没有“目录”字样（图片标题）；仅在未找到目录页时用条目密度识别。
    if not toc_pages:
        for index in range(min(25, len(pages))):
            if page_entry_score(pages[index]) >= 3:
                toc_pages.append(index)

    if not toc_pages:
        return [], []

    expanded = set(toc_pages)
    for start in toc_pages:
        cursor = start + 1
        while cursor < len(pages) and cursor <= start + 4 and page_entry_score(pages[cursor]) >= 3:
            expanded.add(cursor)
            cursor += 1

    toc_pages = sorted(expanded)
    lines: list[str] = []
    for index in toc_pages:
        for raw in pages[index].splitlines():
            line = normalize_toc_line(raw)
            if not line:
                continue
            if any(keyword in line for keyword in FOOTER_KEYWORDS):
                continue
            lines.append(line)

    entries: list[dict] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        prefix, page_no = split_page(line)
        entry = classify_entry(prefix)
        if entry:
            # 章标题可能单独一行，标题与页码在下一行。
            if entry["kind"] == "chapter":
                rest = CHAPTER_RE.sub("", prefix).strip()
                if not rest and CHAPTER_CN_RE.match(prefix):
                    rest = CHAPTER_CN_RE.sub("", prefix).strip()
                if not rest and index + 1 < len(lines):
                    next_prefix, next_page = split_page(lines[index + 1])
                    if classify_entry(next_prefix) is None:
                        if next_page is None:
                            trailing = re.search(r"^(.*?)\s*(\d{1,3})\s*$", next_prefix)
                            if trailing and trailing.group(1).strip():
                                next_prefix = trailing.group(1).strip()
                                next_page = int(trailing.group(2))
                        entry["title"] = f"{prefix} {next_prefix}"
                        if page_no is None:
                            page_no = next_page
                        index += 1
            if page_no is None:
                for lookahead in range(index + 1, min(index + 5, len(lines))):
                    if PAGE_NO_RE.match(lines[lookahead]):
                        page_no = int(lines[lookahead])
                        break
            if page_no is not None:
                entries.append(
                    {"kind": entry["kind"], "number": entry["number"], "title": entry["title"], "page": page_no}
                )
        index += 1

    seen: set[tuple] = set()
    unique: list[dict] = []
    for entry in entries:
        key = (entry["kind"], entry["number"], entry["title"], entry["page"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(entry)

    return toc_pages, unique


def parse_body_headings(pages: list[str]) -> tuple[list[dict], int | None]:
    """目录缺失/乱码时，用正文页首的章标题与节标题兜底。"""
    chapters: list[dict] = []
    sections: list[dict] = []
    for page_index in range(5, len(pages)):
        lines = [normalize_toc_line(raw) for raw in pages[page_index].splitlines() if raw.strip()]
        if not lines:
            continue
        head = lines[:8]

        for line in head[:3]:
            match = CHAPTER_RE.match(line)
            if match and match.group(2).strip():
                chapters.append(
                    {"kind": "chapter", "number": match.group(1), "title": line.strip(), "pdfPage": page_index + 1}
                )
                break

        for position, line in enumerate(head):
            match = SECTION_RE.match(line)
            if match and re.search(r"[\u4e00-\u9fff]", line):
                sections.append(
                    {"kind": "section", "number": match.group(1), "title": line.strip(), "pdfPage": page_index + 1}
                )
                break
            # 部分教材把节号单独一行放在标题下方。
            if re.fullmatch(r"\d+\.\d+", line) and position > 0 and re.search(r"[\u4e00-\u9fff]", head[position - 1]):
                sections.append(
                    {
                        "kind": "section",
                        "number": line,
                        "title": f"{line} {head[position - 1]}",
                        "pdfPage": page_index + 1,
                    }
                )
                break

    if not chapters and not sections:
        return [], None

    first_page = chapters[0]["pdfPage"] if chapters else sections[0]["pdfPage"]
    offset = max(0, first_page - 1)

    seen_chapters: set[str] = set()
    unique_chapters: list[dict] = []
    for entry in sorted(chapters, key=lambda item: item["pdfPage"]):
        number = str(entry["number"])
        if number in seen_chapters:
            continue
        seen_chapters.add(number)
        unique_chapters.append(entry)

    seen_sections: set[str] = set()
    unique_sections: list[dict] = []
    for entry in sorted(sections, key=lambda item: item["pdfPage"]):
        number = str(entry["number"])
        if number in seen_sections:
            continue
        seen_sections.add(number)
        unique_sections.append(entry)

    merged = sorted(
        unique_chapters + unique_sections,
        key=lambda item: (item["pdfPage"], 0 if item["kind"] == "chapter" else 1),
    )
    entries = []
    for entry in merged:
        page = entry["pdfPage"] - offset
        if page < 1:
            continue
        entries.append({"kind": entry["kind"], "number": entry["number"], "title": entry["title"], "page": page})

    return entries, offset


def detect_offset(pages: list[str], entries: list[dict]) -> int | None:
    candidates = [entry for entry in entries if entry["kind"] in ("section", "practice")]
    if not candidates:
        candidates = entries
    if not candidates:
        return None

    best_offset = None
    best_score = 0.0
    for offset in range(0, 31):
        score = 0.0
        for entry in candidates:
            core = title_core(entry["title"])
            if not core:
                continue
            pdf_index = entry["page"] + offset - 1
            if not 0 <= pdf_index < len(pages):
                continue
            head = pages[pdf_index][:400]
            if core in head:
                score += 2 if entry["kind"] == "section" else 1
            elif core in pages[pdf_index]:
                score += 0.5
        if score > best_score:
            best_score = score
            best_offset = offset

    minimum = max(2.0, len(candidates) * 0.3)
    if best_score < minimum:
        return None
    return best_offset


def extract(pdf_path: str) -> dict:
    doc = pymupdf.open(pdf_path)
    try:
        if doc.page_count <= 0:
            raise ValueError("PDF 无有效页面（可能是占位文件）")
        pages = [normalize(page.get_text("text")) for page in doc]
        page_count = doc.page_count
    finally:
        doc.close()

    text_chars = sum(len(text.strip()) for text in pages)
    low_text_pages = sum(1 for text in pages if len(text.strip()) < 20)
    toc_pages, toc_entries = parse_toc(pages)
    toc_source = "toc"
    offset = detect_offset(pages, toc_entries)

    if not any(entry["kind"] == "chapter" for entry in toc_entries):
        body_entries, body_offset = parse_body_headings(pages)
        if any(entry["kind"] == "chapter" for entry in body_entries):
            toc_entries = body_entries
            offset = body_offset
            toc_pages = []
            toc_source = "body"

    return {
        "ok": True,
        "pageCount": page_count,
        "textChars": text_chars,
        "lowTextPages": low_text_pages,
        "tocPages": [index + 1 for index in toc_pages],
        "tocSource": toc_source,
        "offset": offset,
        "tocEntries": toc_entries,
        "pages": [{"pdfPage": index + 1, "text": text} for index, text in enumerate(pages)],
    }


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", required=True)
    parser.add_argument("--out")
    args = parser.parse_args()

    try:
        result = extract(args.pdf)
    except Exception as error:  # noqa: BLE001 - 以 JSON 返回错误，避免调用方解析 stderr
        result = {"ok": False, "error": str(error)}

    payload = json.dumps(result, ensure_ascii=False)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            handle.write(payload)
    else:
        sys.stdout.write(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
