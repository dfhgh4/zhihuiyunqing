"""K12 学科样例题库 xlsx 抽取器（openpyxl）。

用法：
  python question_bank_extract.py --xlsx <path> [--out normalized.json]

输出 JSON（stdout；--out 时同时写文件）：
  {
    "ok": true,
    "version": "v1.0",
    "source": {"file": "...", "sha256": "...", "bytes": 695386},
    "errors": [],
    "warnings": [],
    "stats": {...},
    "knowledgePoints": [...],
    "questions": [...]
  }

约束：
- 只读取 10 个学科 500 题子表，不读取 v1.0 的 20 题样例表，避免重复。
- 判断题统一转为 single_choice，选项固定 A 正确 / B 错误，答案 A/B。
- 知识点按「学科 + 知识点名称」与覆盖表精确匹配；匹配不到直接记为错误。
- 本脚本只做抽取与校验，不写数据库；写库由 src/etl/question-bank.ts 负责。

依赖：pip install openpyxl
"""

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

DEFAULT_XLSX = Path(__file__).resolve().parent.parent / "data" / "question-bank-v1.0.xlsx"

SHEETS = [
    {"sheet": "初中数学500题", "subjectId": "math", "subjectName": "数学", "coverage": "知识点覆盖矩阵"},
    {"sheet": "初中物理500题", "subjectId": "physics", "subjectName": "物理", "coverage": "物理知识点覆盖"},
    {"sheet": "初中化学500题", "subjectId": "chemistry", "subjectName": "化学", "coverage": "化学知识点覆盖"},
    {"sheet": "初中生物500题", "subjectId": "biology", "subjectName": "生物", "coverage": "生物知识点覆盖"},
    {"sheet": "初中语文题库", "subjectId": "chinese", "subjectName": "语文", "coverage": "语文知识点覆盖"},
    {"sheet": "初中英语500题", "subjectId": "english", "subjectName": "英语", "coverage": "英语知识点覆盖"},
    {"sheet": "初中地理500题", "subjectId": "geography", "subjectName": "地理", "coverage": "地理知识点覆盖"},
    {"sheet": "初中历史500题", "subjectId": "history", "subjectName": "历史", "coverage": "历史知识点覆盖"},
    {"sheet": "初中道德与法治500题", "subjectId": "morals", "subjectName": "道德与法治", "coverage": "道德与法治知识点覆盖"},
    {"sheet": "小学科学500题", "subjectId": "science", "subjectName": "科学", "coverage": "科学知识点覆盖"},
]

# 原始题型 → 数据库题型。判断题落为 single_choice，用 A/B 两个固定选项。
TYPE_MAP = {
    "单选题": "single_choice",
    "多选题": "multi_choice",
    "填空题": "fill_blank",
    "判断题": "single_choice",
}

CN_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
JUDGE_TRUE = {"A", "正确", "对", "是", "√", "T", "TRUE"}
JUDGE_FALSE = {"B", "错误", "错", "否", "×", "F", "FALSE"}


def norm_header(value):
    """难度(1-5) / 难度（1-5）都归一为 难度。"""
    if value is None:
        return ""
    text = str(value)
    for sep in ("(", "（"):
        if sep in text:
            text = text.split(sep, 1)[0]
    return text.strip()


def parse_grade(text):
    """七年级上 → (7, 上)；九年级 → (9, 全)；高一上 → (10, 上)。"""
    value = str(text or "").strip()
    match = re.fullmatch(r"([一二三四五六七八九])年级([上下])?", value)
    if match:
        return CN_NUM[match.group(1)], match.group(2) or "全"
    match = re.fullmatch(r"高([一二三])([上下])?", value)
    if match:
        return {"一": 10, "二": 11, "三": 12}[match.group(1)], match.group(2) or "全"
    return None


def read_sheet(workbook, name):
    if name not in workbook.sheetnames:
        raise SystemExit(f"缺少工作表：{name}")
    sheet = workbook[name]
    headers = [sheet.cell(1, column).value for column in range(1, sheet.max_column + 1)]
    index = {norm_header(header): position for position, header in enumerate(headers) if header}
    rows = []
    for row_number in range(2, sheet.max_row + 1):
        values = [sheet.cell(row_number, column).value for column in range(1, sheet.max_column + 1)]
        if any(value not in (None, "") for value in values):
            rows.append((row_number, values))
    return index, rows


def cell(values, index, key):
    position = index.get(key)
    if position is None:
        return ""
    value = values[position]
    return "" if value is None else str(value).strip()


def add_error(errors, sheet, row, message):
    errors.append({"sheet": sheet, "row": row, "message": message})


def extract(path):
    workbook = openpyxl.load_workbook(path, data_only=True)
    errors = []
    warnings = []
    knowledge_points = []
    questions = []
    stats = {"sheets": {}, "totals": {"questions": 0, "knowledgePoints": 0}}

    seen_refs = {}
    for config in SHEETS:
        subject_id = config["subjectId"]
        sheet_name = config["sheet"]
        index, rows = read_sheet(workbook, sheet_name)
        coverage_index, coverage_rows = read_sheet(workbook, config["coverage"])

        # ---------- 知识点覆盖表 ----------
        kp_by_name = {}
        kp_codes = set()
        subject_kps = []
        for row_number, values in coverage_rows:
            code = cell(values, coverage_index, "知识点编号")
            name = cell(values, coverage_index, "知识点")
            grade_text = cell(values, coverage_index, "年级")
            chapter = cell(values, coverage_index, "章节") or cell(values, coverage_index, "章节/模块")
            question_count = cell(values, coverage_index, "题量")
            difficulty_min = cell(values, coverage_index, "难度下限")
            difficulty_max = cell(values, coverage_index, "难度上限")
            if not code or not name:
                add_error(errors, config["coverage"], row_number, "知识点编号或知识点为空")
                continue
            parsed = parse_grade(grade_text)
            if parsed is None:
                add_error(errors, config["coverage"], row_number, f"无法解析年级：{grade_text}")
                continue
            grade, semester = parsed
            if code in kp_codes:
                add_error(errors, config["coverage"], row_number, f"知识点编号重复：{code}")
                continue
            if name in kp_by_name:
                add_error(errors, config["coverage"], row_number, f"知识点名称重复：{name}")
                continue
            kp_codes.add(code)
            kp = {
                "code": code,
                "subjectId": subject_id,
                "subjectName": config["subjectName"],
                "name": name,
                "grade": grade,
                "semester": semester,
                "chapter": chapter or None,
                "order": len(subject_kps),
                "questionCount": int(question_count) if question_count.isdigit() else None,
                "difficultyMin": int(difficulty_min) if difficulty_min.isdigit() else None,
                "difficultyMax": int(difficulty_max) if difficulty_max.isdigit() else None,
            }
            kp_by_name[name] = kp
            subject_kps.append(kp)

        # ---------- 题目表 ----------
        type_counts = Counter()
        difficulty_counts = Counter()
        grade_counts = Counter()
        stem_counts = Counter()
        subject_questions = []
        for row_number, values in rows:
            ref = cell(values, index, "题目ID")
            subject_field = cell(values, index, "学科")
            original_type = cell(values, index, "题型")
            stem = cell(values, index, "题干")
            solution = cell(values, index, "解析")
            answer_text = cell(values, index, "答案")
            difficulty_text = cell(values, index, "难度")
            grade_text = cell(values, index, "年级")
            kp_name = cell(values, index, "知识点")
            chapter = cell(values, index, "单元/模块")
            textbook = cell(values, index, "教材版本")
            source_type = cell(values, index, "来源类型")
            copyright_text = cell(values, index, "版权归属")
            license_note = cell(values, index, "许可说明")
            options_raw = [cell(values, index, key) for key in ("选项A", "选项B", "选项C", "选项D")]

            if not ref:
                add_error(errors, sheet_name, row_number, "题目ID为空")
                continue
            if ref in seen_refs:
                add_error(errors, sheet_name, row_number, f"题目ID与 {seen_refs[ref]} 重复：{ref}")
                continue
            seen_refs[ref] = f"{sheet_name}!{row_number}"
            if not stem:
                add_error(errors, sheet_name, row_number, f"{ref} 题干为空")
                continue
            if not answer_text:
                add_error(errors, sheet_name, row_number, f"{ref} 答案为空")
                continue
            if not solution:
                add_error(errors, sheet_name, row_number, f"{ref} 解析为空")
                continue
            if subject_field.replace("初中", "").replace("小学", "").replace("高中", "") != config["subjectName"]:
                add_error(errors, sheet_name, row_number, f"{ref} 学科字段不符：{subject_field}")
                continue
            parsed_grade = parse_grade(grade_text)
            if parsed_grade is None:
                add_error(errors, sheet_name, row_number, f"{ref} 无法解析年级：{grade_text}")
                continue
            difficulty = int(difficulty_text) if difficulty_text.isdigit() else None
            if difficulty is None or difficulty < 1 or difficulty > 5:
                add_error(errors, sheet_name, row_number, f"{ref} 难度非法：{difficulty_text}")
                continue
            if original_type not in TYPE_MAP:
                add_error(errors, sheet_name, row_number, f"{ref} 未知题型：{original_type}")
                continue
            kp = kp_by_name.get(kp_name)
            if kp is None:
                add_error(errors, sheet_name, row_number, f"{ref} 知识点不在覆盖表中：{kp_name}")
                continue

            db_type = TYPE_MAP[original_type]
            answer_value = answer_text
            options = None

            if original_type == "单选题":
                if answer_value not in ("A", "B", "C", "D"):
                    add_error(errors, sheet_name, row_number, f"{ref} 单选答案非法：{answer_value}")
                    continue
                if any(not text for text in options_raw):
                    add_error(errors, sheet_name, row_number, f"{ref} 单选选项不足 4 个")
                    continue
                if len(set(options_raw)) != 4:
                    add_error(errors, sheet_name, row_number, f"{ref} 单选选项重复")
                    continue
                options = [{"key": key, "text": text} for key, text in zip("ABCD", options_raw)]
            elif original_type == "多选题":
                if not re.fullmatch(r"[ABCD]{2,4}", answer_value) or len(set(answer_value)) != len(answer_value):
                    add_error(errors, sheet_name, row_number, f"{ref} 多选答案非法：{answer_value}")
                    continue
                if any(not text for text in options_raw) or len(set(options_raw)) != 4:
                    add_error(errors, sheet_name, row_number, f"{ref} 多选选项不完整或重复")
                    continue
                options = [{"key": key, "text": text} for key, text in zip("ABCD", options_raw)]
            elif original_type == "判断题":
                if answer_value in JUDGE_TRUE:
                    answer_value = "A"
                elif answer_value in JUDGE_FALSE:
                    answer_value = "B"
                else:
                    add_error(errors, sheet_name, row_number, f"{ref} 判断答案非法：{answer_value}")
                    continue
                options = [{"key": "A", "text": "正确"}, {"key": "B", "text": "错误"}]
            else:  # 填空题
                if any(options_raw):
                    add_error(errors, sheet_name, row_number, f"{ref} 填空题不应有选项")
                    continue

            grade, semester = parsed_grade
            question = {
                "ref": ref,
                "subjectId": subject_id,
                "type": db_type,
                "originalType": original_type,
                "stem": stem,
                "options": options,
                "answer": {"value": answer_value},
                "solution": solution,
                "difficulty": difficulty,
                "grade": grade,
                "semester": semester,
                "textbook": textbook or None,
                "chapter": chapter or None,
                "knowledgePoint": kp_name,
                "kpCode": kp["code"],
                "sourceType": source_type or None,
                "copyright": copyright_text or None,
                "licenseNote": license_note or None,
            }
            subject_questions.append(question)
            type_counts[original_type] += 1
            difficulty_counts[str(difficulty)] += 1
            grade_counts[f"{grade}{semester}"] += 1
            stem_counts[stem] += 1

        duplicate_stems = {stem: count for stem, count in stem_counts.items() if count > 1}
        if duplicate_stems:
            warnings.append(
                {
                    "sheet": sheet_name,
                    "message": f"{len(duplicate_stems)} 组题干重复（题目ID不同，按题干+选项去重后仍保留）",
                    "samples": list(duplicate_stems.items())[:5],
                }
            )

        knowledge_points.extend(subject_kps)
        questions.extend(subject_questions)
        stats["sheets"][sheet_name] = {
            "subjectId": subject_id,
            "subjectName": config["subjectName"],
            "knowledgePoints": len(subject_kps),
            "questions": len(subject_questions),
            "types": dict(type_counts),
            "difficulty": dict(sorted(difficulty_counts.items())),
            "grades": dict(sorted(grade_counts.items())),
            "duplicateStems": len(duplicate_stems),
        }

    stats["totals"] = {
        "questions": len(questions),
        "knowledgePoints": len(knowledge_points),
        "types": dict(Counter(question["originalType"] for question in questions)),
        "subjects": len({question["subjectId"] for question in questions}),
    }

    return {
        "ok": len(errors) == 0,
        "version": "v1.0",
        "source": {
            "file": str(path),
            "name": Path(path).name,
            "bytes": Path(path).stat().st_size,
            "sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest(),
        },
        "errors": errors,
        "warnings": warnings,
        "stats": stats,
        "knowledgePoints": knowledge_points,
        "questions": questions,
    }


def main():
    parser = argparse.ArgumentParser(description="K12 学科样例题库 xlsx 抽取器")
    parser.add_argument("--xlsx", default=str(DEFAULT_XLSX), help="题库 xlsx 路径")
    parser.add_argument("--out", default=None, help="可选：同时写入 JSON 文件")
    args = parser.parse_args()

    path = Path(args.xlsx)
    if not path.exists():
        raise SystemExit(f"题库文件不存在：{path}（可用 --xlsx 指定）")

    result = extract(path)
    payload = json.dumps(result, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(payload + "\n", encoding="utf-8")
    sys.stdout.write(payload)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
