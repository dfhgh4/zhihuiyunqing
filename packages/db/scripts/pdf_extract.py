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
import hashlib
import json
import os
import re
import sys
from pathlib import Path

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
SECTION_CN_RE = re.compile(r"^第\s*(\d+|[一二三四五六七八九十百]+)\s*节\s*(.*)$")
PRACTICE_RE = re.compile(r"^综合实践(?:项目)?\s*(.+)$")
PAGE_NO_RE = re.compile(r"^\d{1,3}$")
PAGE_SUFFIX_RE = re.compile(r"(\d{1,3})\s*$")
LEADER_CHARS = " .．·…\t\u3000"
TRAILING_PAGE_RE = re.compile(r"^(.*?)\s+(\d{1,3})\s*$")
CJK_RE = re.compile(r"[^\u4e00-\u9fffA-Za-z0-9]+")
TOC_NOISE_SUFFIX_RE = re.compile(r"[\s:;,.，。、·…\-—]+[A-Za-z]{1,4}\d*$")
TOC_ASCII_SUFFIX_RE = re.compile(r"(?<=[\u4e00-\u9fff])[a-z]{1,4}$")
TOC_PUNCT_SUFFIX_RE = re.compile(r"[\s:;,.，。、·…\-—]+$")
ENTRY_PREFIX_RE = re.compile(
    r"^(第\s*(\d+|[一二三四五六七八九十百]+)\s*[章节]|[一二三四五六七八九十]+[、．.]|\d+(?:\.\d+)+|综合实践)"
)
DEFAULT_OCR_CACHE = Path(__file__).resolve().parents[3] / ".data" / "ocr-cache"
DEFAULT_TESSDATA = Path(__file__).resolve().parents[3] / ".data" / "tessdata"
_OCR_ENGINE = None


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


def clean_toc_title(title: str) -> str:
    """清理 OCR 噪声：弯引号分隔符、标题尾部粘连的字母噪声与标点。"""
    title = title.replace("“", " ").replace("”", " ")
    title = TOC_NOISE_SUFFIX_RE.sub("", title)
    title = TOC_ASCII_SUFFIX_RE.sub("", title)
    title = TOC_PUNCT_SUFFIX_RE.sub("", title)
    return re.sub(r"\s+", " ", title).strip()


def clamp_page(page_no: int | None, page_count: int) -> int | None:
    """OCR 可能把前导数字粘进页码（如 463 实为 63）；按 PDF 页数收敛。"""
    if page_no is None or page_no <= page_count:
        return page_no
    digits = str(page_no)
    while len(digits) > 1 and int(digits) > page_count:
        digits = digits[1:]
    value = int(digits)
    return value if value <= page_count else None


def split_page(line: str) -> tuple[str, int | None]:
    """拆出行尾页码：支持点线引导页与空格分隔页（线性扫描，避免正则回溯）。"""
    match = TRAILING_PAGE_RE.match(line)
    if match and match.group(1).strip():
        prefix = match.group(1).strip()
        if ENTRY_PREFIX_RE.match(prefix):
            return prefix, int(match.group(2))

    # 点线引导：标题......12 / 标题 . . . 12；要求至少两个分隔符。
    suffix = PAGE_SUFFIX_RE.search(line)
    if suffix:
        raw_head = line[: suffix.start()]
        head = raw_head.rstrip(LEADER_CHARS)
        if head.strip() and len(raw_head) - len(head) >= 2:
            return head.strip(), int(suffix.group(1))

    # OCR 常把页码直接粘在章/节标题尾部，如「第一章 生物的生殖:es2」。
    if ENTRY_PREFIX_RE.match(line):
        fused = re.match(r"^(.*?)(\d{1,3})$", line)
        if fused and fused.group(1).strip():
            return fused.group(1).strip(), int(fused.group(2))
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
    section_cn = SECTION_CN_RE.match(line)
    if section_cn:
        return {"kind": "section", "number": section_cn.group(1), "title": line}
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
        page_no = clamp_page(page_no, len(pages))
        entry = classify_entry(prefix)
        if entry:
            # 章标题可能单独一行，标题与页码在下一行。
            if entry["kind"] == "chapter":
                chapter_match = CHAPTER_RE.match(prefix)
                rest = chapter_match.group(2).strip() if chapter_match else ""
                if not rest:
                    cn_match = CHAPTER_CN_RE.match(prefix)
                    if cn_match:
                        rest = cn_match.group(2).strip()
                if not rest and index + 1 < len(lines):
                    next_prefix, next_page = split_page(lines[index + 1])
                    next_page = clamp_page(next_page, len(pages))
                    if classify_entry(next_prefix) is None:
                        if next_page is None:
                            trailing = re.search(r"^(.*?)\s*(\d{1,3})\s*$", next_prefix)
                            if trailing and trailing.group(1).strip():
                                next_prefix = trailing.group(1).strip()
                                next_page = clamp_page(int(trailing.group(2)), len(pages))
                        entry["title"] = f"{prefix} {next_prefix}"
                        if page_no is None:
                            page_no = next_page
                        index += 1
            if page_no is None:
                for lookahead in range(index + 1, min(index + 5, len(lines))):
                    if PAGE_NO_RE.match(lines[lookahead]):
                        page_no = clamp_page(int(lines[lookahead]), len(pages))
                        if page_no is not None:
                            break
            if page_no is not None:
                entries.append(
                    {
                        "kind": entry["kind"],
                        "number": entry["number"],
                        "title": clean_toc_title(entry["title"]),
                        "page": page_no,
                    }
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
            match = SECTION_RE.match(line) or SECTION_CN_RE.match(line)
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


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def get_ocr_engine(threads: int):
    global _OCR_ENGINE
    if _OCR_ENGINE is None:
        from rapidocr_onnxruntime import RapidOCR

        kwargs = {"intra_op_num_threads": threads} if threads > 0 else {}
        _OCR_ENGINE = RapidOCR(**kwargs)
    return _OCR_ENGINE


def clean_ocr_text(text: str) -> str:
    text = text.replace("\f", "")
    text = re.sub(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])", "", text)
    text = re.sub(r"\s+([，。；：！？、）】])", r"\1", text)
    return text.strip()


def get_tess_engine(tessdata: str, lang: str):
    from tesserocr import PSM, PyTessBaseAPI

    if not Path(tessdata).exists():
        raise RuntimeError(f"Tesseract tessdata 不存在：{tessdata}")
    return PyTessBaseAPI(path=tessdata, lang=lang, psm=PSM.AUTO)


def ocr_page(page: pymupdf.Page, dpi: int, engine, engine_name: str) -> str:
    pix = page.get_pixmap(dpi=dpi)
    if engine_name == "tesseract":
        import io

        from PIL import Image

        image = Image.open(io.BytesIO(pix.tobytes("png")))
        image.load()
        engine.SetImage(image)
        return clean_ocr_text(engine.GetUTF8Text())

    result, _ = engine(pix.tobytes("png"))
    if not result:
        return ""
    return clean_ocr_text("\n".join(str(item[1]).strip() for item in result if item[1]))


def extract(
    pdf_path: str,
    ocr_mode: str = "off",
    ocr_dpi: int = 120,
    ocr_min_chars: int = 30,
    ocr_cache: str | None = None,
    ocr_threads: int = 4,
    ocr_engine: str = "rapidocr",
    ocr_lang: str = "chi_sim",
    tessdata: str | None = None,
) -> dict:
    doc = pymupdf.open(pdf_path)
    pages: list[str] = []
    ocr_pages = 0
    engine = None
    try:
        if doc.page_count <= 0:
            raise ValueError("PDF 无有效页面（可能是占位文件）")
        page_count = doc.page_count
        cache_root = Path(ocr_cache) if ocr_cache else DEFAULT_OCR_CACHE
        pdf_hash: str | None = None
        for index, page in enumerate(doc):
            text = normalize(page.get_text("text"))
            need_ocr = ocr_mode == "always" or (
                ocr_mode == "auto" and len(text.strip()) < ocr_min_chars
            )
            if need_ocr:
                if pdf_hash is None:
                    pdf_hash = file_sha256(Path(pdf_path))
                cache_dir = f"{ocr_engine}-{ocr_lang}-dpi{ocr_dpi}"
                cache_path = cache_root / pdf_hash / cache_dir / f"p{index + 1:04d}.txt"
                if cache_path.exists():
                    ocr_text = cache_path.read_text(encoding="utf-8")
                else:
                    if engine is None:
                        engine = (
                            get_tess_engine(tessdata or str(DEFAULT_TESSDATA), ocr_lang)
                            if ocr_engine == "tesseract"
                            else get_ocr_engine(ocr_threads)
                        )
                    ocr_text = ocr_page(page, ocr_dpi, engine, ocr_engine)
                    cache_path.parent.mkdir(parents=True, exist_ok=True)
                    cache_path.write_text(ocr_text, encoding="utf-8")
                if len(ocr_text.strip()) > len(text.strip()):
                    text = normalize(ocr_text)
                ocr_pages += 1
                if ocr_pages % 10 == 0:
                    print(
                        f"[ocr] {Path(pdf_path).name} page {index + 1}/{page_count}",
                        file=sys.stderr,
                    )
            pages.append(text)
    finally:
        if ocr_engine == "tesseract" and engine is not None:
            engine.End()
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
        "ocrMode": ocr_mode,
        "ocrEngine": ocr_engine,
        "ocrPages": ocr_pages,
        "pages": [{"pdfPage": index + 1, "text": text} for index, text in enumerate(pages)],
    }


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", required=True)
    parser.add_argument("--out")
    parser.add_argument(
        "--ocr",
        choices=["off", "auto", "always"],
        default=os.environ.get("PDF_OCR_MODE", "off"),
    )
    parser.add_argument("--ocr-dpi", type=int, default=int(os.environ.get("PDF_OCR_DPI", "120")))
    parser.add_argument(
        "--ocr-min-chars",
        type=int,
        default=int(os.environ.get("PDF_OCR_MIN_CHARS", "30")),
    )
    parser.add_argument(
        "--ocr-cache",
        default=os.environ.get("PDF_OCR_CACHE", str(DEFAULT_OCR_CACHE)),
    )
    parser.add_argument(
        "--ocr-threads",
        type=int,
        default=int(os.environ.get("PDF_OCR_THREADS", "4")),
    )
    parser.add_argument(
        "--ocr-engine",
        choices=["rapidocr", "tesseract"],
        default=os.environ.get("PDF_OCR_ENGINE", "rapidocr"),
    )
    parser.add_argument(
        "--ocr-lang",
        default=os.environ.get("PDF_OCR_LANG", "chi_sim"),
    )
    parser.add_argument(
        "--tessdata",
        default=os.environ.get("PDF_TESSDATA", str(DEFAULT_TESSDATA)),
    )
    args = parser.parse_args()

    try:
        result = extract(
            args.pdf,
            ocr_mode=args.ocr,
            ocr_dpi=args.ocr_dpi,
            ocr_min_chars=args.ocr_min_chars,
            ocr_cache=args.ocr_cache,
            ocr_threads=args.ocr_threads,
            ocr_engine=args.ocr_engine,
            ocr_lang=args.ocr_lang,
            tessdata=args.tessdata,
        )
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
